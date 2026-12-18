/**
 * Unified Multi-Provider AI Chat Service
 * Supports:
 * 1. Google Gemini (Official SDK + Custom Base URL support + Search Grounding)
 * 2. OpenRouter
 * 3. Sumopod
 * 4. NaraRouter
 * 5. Maia Router
 * 6. Custom Proxy (any OpenAI-compatible endpoint)
 */

import { ChatMode, ProviderId } from "../types";
import {
  getActiveProviderConfig,
  extractProviderErrorMessage,
  callOpenAiChatWithFallback,
  hasServerGeminiKey,
  refreshServerGeminiStatus,
  safeParseResponse,
  isValidRelayResponse,
} from "./apiKeyStorage";
import {
  PROVIDERS,
  normalizeBaseUrl,
  isOpenAiCompatibleGeminiUrl,
} from "./providers";

export class GeminiApiKeyMissingError extends Error {
  constructor(message = "Konfigurasi API Provider belum diatur.") {
    super(message);
    this.name = "GeminiApiKeyMissingError";
  }
}

export interface ChatExecutionResult {
  text: string;
  groundingUrls?: { uri: string; title: string }[];
  providerId: ProviderId;
  modelUsed: string;
}

const getSystemInstructionForMode = (mode: ChatMode, isGemini: boolean): string => {
  const formattingGuide = isGemini
    ? "Gunakan struktur paragraf yang rapi, jelas, dan spasi antar baris yang nyaman dibaca. Jika memberikan daftar, gunakan penomoran angka 1, 2, 3."
    : "Gunakan struktur paragraf yang rapi, jelas, dan spasi antar baris yang nyaman dibaca. Gunakan format daftar bernomor (1, 2, 3) atau blok kode bila relevan.";

  switch (mode) {
    case 'thinking':
      return `${formattingGuide} Anda adalah ahli logika dan analisis mendalam. Uraikan langkah penalaran secara sistematis, tajam, dan koheren sebelum menarik kesimpulan.`;
    case 'search':
      return `${formattingGuide} Anda adalah asisten pencarian web yang akurat. Jawab prompt pengguna dengan informasi yang relevan dan faktual, serta WAJIB sertakan daftar link website referensi yang valid dalam format Markdown [Judul Website](https://...) yang berkaitan langsung dengan topik prompt pada bagian "Sumber Referensi:".`;
    case 'study':
      return `${formattingGuide} Anda adalah tutor pendidikan yang sabar dan terstruktur. Jelaskan konsep dengan bahasa yang mudah dipahami, bertahap, beserta contoh konkret.`;
    case 'research':
      return `${formattingGuide} Anda adalah peneliti senior. Susun laporan riset komprehensif yang mencakup ringkasan eksekutif, analisis multi-perspektif, dan kesimpulan terstruktur.`;
    default:
      return `${formattingGuide} Anda adalah asisten AI yang cerdas, responsif, dan ringkas.`;
  }
};

const cleanExtractedUrl = (raw: string): string | null => {
  const trimmed = raw.trim().replace(/[),.;:!?\]}>'"]+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.hostname === 'example.com' || parsed.hostname.endsWith('.example.com')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
};

const extractReferenceUrls = (
  data: any,
  text: string,
  includeTextUrls: boolean
): { uri: string; title: string }[] | undefined => {
  const results: { uri: string; title: string }[] = [];
  const seenUris = new Set<string>();

  const pushLink = (rawUri?: string, rawTitle?: string) => {
    if (!rawUri) return;
    const validUri = cleanExtractedUrl(String(rawUri));
    if (!validUri || seenUris.has(validUri)) return;
    seenUris.add(validUri);
    let fallbackHost = 'Referensi Terkait';
    try {
      fallbackHost = new URL(validUri).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
    results.push({
      uri: validUri,
      title: (rawTitle || '').trim() || fallbackHost,
    });
  };

  // 1. OpenAI / OpenRouter message annotations (url_citation)
  const annotations = data?.choices?.[0]?.message?.annotations;
  if (Array.isArray(annotations)) {
    for (const ann of annotations) {
      if (ann?.type === 'url_citation') {
        pushLink(ann.url_citation?.url || ann.url, ann.url_citation?.title || ann.title);
      } else if (ann?.url) {
        pushLink(ann.url, ann.title);
      }
    }
  }

  // 2. Gateway / Perplexity citations array
  if (Array.isArray(data?.citations)) {
    for (const c of data.citations) {
      if (typeof c === 'string') {
        pushLink(c);
      } else if (c && typeof c === 'object') {
        pushLink(c.url || c.uri || c.link, c.title || c.name);
      }
    }
  }

  // 3. Generic sources / references / web_results arrays
  for (const field of ['sources', 'references', 'web_results']) {
    const arr = data?.[field];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (typeof item === 'string') {
          pushLink(item);
        } else if (item && typeof item === 'object') {
          pushLink(item.url || item.uri || item.link, item.title || item.name);
        }
      }
    }
  }

  // 4. Gemini groundingMetadata chunks if gateway forwarded Gemini payload
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (Array.isArray(chunks)) {
    for (const c of chunks) {
      if (c?.web?.uri) pushLink(c.web.uri, c.web.title);
      else if (c?.retrievedContext?.uri) pushLink(c.retrievedContext.uri, c.retrievedContext.title);
    }
  }

  // 5. Extract Markdown links & bare URLs from response text when in search mode or markdown links exist
  if (text) {
    const mdRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = mdRegex.exec(text)) !== null) {
      pushLink(match[2], match[1]);
    }
    if (includeTextUrls) {
      const bareRegex = /(https?:\/\/[^\s<>()[\]"']+)/g;
      while ((match = bareRegex.exec(text)) !== null) {
        pushLink(match[1]);
      }
    }
  }

  return results.length > 0 ? results : undefined;
};

/**
 * Extract assistant text from diverse OpenAI/Anthropic/Gemini proxy response payloads.
 */
const extractOpenAiCompatibleText = (data: any): string => {
  const choice = data?.choices?.[0];
  if (choice) {
    const msg = choice.message;
    if (msg) {
      let mainText = '';
      if (typeof msg.content === 'string') {
        mainText = msg.content;
      } else if (Array.isArray(msg.content)) {
        mainText = msg.content
          .map((part: any) => (typeof part === 'string' ? part : part?.text || ''))
          .join('');
      }

      const reasoning = msg.reasoning_content || msg.reasoning || '';
      if (mainText.trim()) {
        return mainText;
      }
      if (typeof reasoning === 'string' && reasoning.trim()) {
        return reasoning;
      }
    }

    if (typeof choice.text === 'string' && choice.text.trim()) {
      return choice.text;
    }
  }

  if (Array.isArray(data?.content)) {
    const text = data.content
      .filter((b: any) => b?.type === 'text' || typeof b?.text === 'string')
      .map((b: any) => b.text)
      .join('\n');
    if (text.trim()) return text;
  }

  const geminiCandidateText = data?.candidates?.[0]?.content?.parts
    ?.map((p: any) => p?.text || '')
    .join('');
  if (geminiCandidateText && geminiCandidateText.trim()) {
    return geminiCandidateText;
  }

  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }

  return '';
};

const appendReferencesIntoAnswerText = (
  text: string,
  groundingUrls?: { uri: string; title: string }[]
): string => {
  if (!groundingUrls || groundingUrls.length === 0) return text;
  const missing = groundingUrls.filter((link) => !text.includes(link.uri));
  if (missing.length === 0) return text;
  const refLines = missing
    .map((link, idx) => `${idx + 1}. [${link.title}](${link.uri})`)
    .join('\n');
  return `${text.trimEnd()}\n\n**Sumber Referensi:**\n${refLines}`;
};

const runNativeGemini = async (
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant'; content: string }[],
  apiKey: string,
  baseUrl: string,
  modelName: string
): Promise<ChatExecutionResult> => {
  const cleanBase = normalizeBaseUrl(baseUrl).replace(/\/(v1beta|v1)(\/models)?$/i, '');
  const cleanModel = modelName.replace(/^models\//, '');

  try {
    const res = await fetch('/api/gemini/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        mode,
        history,
        model: cleanModel,
        baseUrl: cleanBase || 'https://generativelanguage.googleapis.com',
        apiKey,
      }),
    });

    const parsed = await safeParseResponse(res);
    if (isValidRelayResponse(res, parsed)) {
      const data = parsed.data || {};
      if (!res.ok) {
        throw new Error(extractProviderErrorMessage(data, res.status));
      }

      const rawText = data?.text || 'Maaf, model tidak mengembalikan teks jawaban.';
      const groundingUrls =
        Array.isArray(data?.groundingUrls) && data.groundingUrls.length > 0
          ? data.groundingUrls
          : extractReferenceUrls(data, rawText, mode === 'search');
      const text =
        mode === 'search' ? appendReferencesIntoAnswerText(rawText, groundingUrls) : rawText;

      return {
        text,
        groundingUrls,
        providerId: 'google_gemini',
        modelUsed: data?.modelUsed || cleanModel,
      };
    }
  } catch (err: any) {
    // Re-throw genuine API / provider errors; only fall back on transport failure reaching Express
    if (err instanceof Error && !/failed to fetch|networkerror|load failed/i.test(err.message)) {
      throw err;
    }
  }

  if (!apiKey) {
    throw new Error(
      'Server backend Gemini tidak dapat dijangkau. Masukkan API Key Google Gemini Anda di Settings API atau pastikan server backend (server.ts) aktif.'
    );
  }

  // Static hosting fallback when Express backend is absent and user provided their own API Key
  const targetBase = cleanBase || 'https://generativelanguage.googleapis.com';
  const systemInstruction = getSystemInstructionForMode(mode, true);
  const contents = history
    .filter((h) => h.content && h.content.trim().length > 0)
    .map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: h.content }],
    }));
  contents.push({ role: 'user', parts: [{ text: prompt }] });

  const executeDirectRest = async (useSearchTool: boolean) => {
    const bodyPayload: Record<string, any> = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
    };
    if (useSearchTool && mode === 'search') {
      bodyPayload.tools = [{ google_search: {} }];
    }

    const res = await fetch(
      `${targetBase}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(bodyPayload),
      }
    );
    const parsed = await safeParseResponse(res);
    return { res, parsed };
  };

  let { res, parsed } = await executeDirectRest(mode === 'search');
  if (!res.ok && res.status === 400 && mode === 'search') {
    const retry = await executeDirectRest(false);
    res = retry.res;
    parsed = retry.parsed;
  }

  if (!res.ok) {
    throw new Error(extractProviderErrorMessage(parsed.data, res.status));
  }

  const rawText = extractOpenAiCompatibleText(parsed.data) || 'Maaf, model tidak mengembalikan teks jawaban.';
  const groundingUrls = extractReferenceUrls(parsed.data, rawText, mode === 'search');
  const text = mode === 'search' ? appendReferencesIntoAnswerText(rawText, groundingUrls) : rawText;

  return {
    text,
    groundingUrls,
    providerId: 'google_gemini',
    modelUsed: cleanModel,
  };
};

const runOpenAiCompatible = async (
  providerId: ProviderId,
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant'; content: string }[],
  baseUrl: string,
  modelName: string,
  apiKey: string
): Promise<ChatExecutionResult> => {
  const systemInstruction = getSystemInstructionForMode(mode, false);

  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
    { role: 'system', content: systemInstruction },
    ...history
      .filter((h) => h.content && h.content.trim().length > 0)
      .map((h) => ({
        role: h.role,
        content: h.content,
      })),
    { role: 'user', content: prompt },
  ];

  const payload: Record<string, any> = {
    model: modelName,
    messages,
    stream: false,
  };

  if (mode === 'search' && providerId === 'openrouter') {
    payload.plugins = [{ id: 'web', max_results: 5 }];
  }

  const { ok, status, data } = await callOpenAiChatWithFallback({
    providerId,
    baseUrl,
    apiKey,
    payload,
  });

  if (!ok) {
    throw new Error(extractProviderErrorMessage(data, status));
  }

  const rawText = extractOpenAiCompatibleText(data);
  if (!rawText) {
    throw new Error(
      `Provider ${PROVIDERS[providerId].name} merespons sukses tetapi tidak mengembalikan teks jawaban pada model "${modelName}".`
    );
  }

  const groundingUrls = extractReferenceUrls(data, rawText, mode === 'search');
  const text = mode === 'search' ? appendReferencesIntoAnswerText(rawText, groundingUrls) : rawText;

  return {
    text,
    groundingUrls,
    providerId,
    modelUsed: data?.model || modelName,
  };
};

/**
 * Send a chat message using whichever AI Provider (of the 6 supported providers)
 * is currently active in local Settings.
 */
export const sendAiChatMessage = async (
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant'; content: string }[]
): Promise<ChatExecutionResult> => {
  const { providerId, config, effectiveApiKey } = getActiveProviderConfig();
  const meta = PROVIDERS[providerId];
  const baseUrl = normalizeBaseUrl(config.baseUrl || meta.defaultBaseUrl);
  const modelName = (config.model || meta.defaultModel).trim();
  const apiKey = (effectiveApiKey || '').trim();

  if (!baseUrl) {
    throw new GeminiApiKeyMissingError(
      `Base URL untuk ${meta.name} belum diatur. Silakan buka Settings API untuk mengisi Base URL.`
    );
  }

  if (!modelName) {
    throw new GeminiApiKeyMissingError(
      `Nama Model AI Chat untuk ${meta.name} belum diatur. Silakan buka Settings API untuk mengisi Model AI.`
    );
  }

  if (providerId === 'google_gemini' && !apiKey && !hasServerGeminiKey()) {
    await refreshServerGeminiStatus();
  }

  if (
    providerId !== 'custom_proxy' &&
    !apiKey &&
    !(providerId === 'google_gemini' && hasServerGeminiKey())
  ) {
    throw new GeminiApiKeyMissingError(
      `API Key untuk ${meta.name} belum diatur. Silakan masukkan API Key Anda melalui menu Settings API.`
    );
  }

  const useGeminiNative =
    providerId === 'google_gemini' && !isOpenAiCompatibleGeminiUrl(baseUrl);

  if (useGeminiNative) {
    return runNativeGemini(prompt, mode, history, apiKey, baseUrl, modelName);
  }

  return runOpenAiCompatible(providerId, prompt, mode, history, baseUrl, modelName, apiKey);
};

/**
 * Backward-compatible alias
 */
export const getGeminiResponse = sendAiChatMessage;
