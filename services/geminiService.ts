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
  GEMINI_FALLBACK_MODELS,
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
  searchNotice?: string;
}

const getSystemInstructionForMode = (mode: ChatMode, isGemini: boolean, allowWebSearchPrompt: boolean = true): string => {
  const formattingGuide = isGemini
    ? "Gunakan struktur paragraf yang rapi, jelas, dan spasi antar baris yang nyaman dibaca. Jika memberikan daftar, gunakan penomoran angka 1, 2, 3."
    : "Gunakan struktur paragraf yang rapi, jelas, dan spasi antar baris yang nyaman dibaca. Gunakan format daftar bernomor (1, 2, 3) atau blok kode bila relevan.";

  switch (mode) {
    case 'thinking':
      return `${formattingGuide} Anda adalah ahli logika dan analisis mendalam. Uraikan langkah penalaran secara sistematis, tajam, dan koheren sebelum menarik kesimpulan.`;
    case 'search':
      return allowWebSearchPrompt
        ? `${formattingGuide} Anda adalah asisten pencarian web yang akurat. Jawab prompt pengguna dengan informasi yang relevan dan faktual, serta WAJIB sertakan daftar link website referensi yang valid dalam format Markdown [Judul Website](https://...) yang berkaitan langsung dengan topik prompt pada bagian "Sumber Referensi:".`
        : `${formattingGuide} Anda adalah asisten informasi yang akurat. Jawab pertanyaan pengguna dengan jelas dan faktual berdasarkan pengetahuan yang tersedia. Jangan membuat atau mengarang URL website palsu.`;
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
    if (
      parsed.hostname === 'aistudio.google.com' &&
      (parsed.pathname.includes('rate-limit') || parsed.pathname.includes('docs/rate-limits'))
    ) {
      return null;
    }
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
      const searchDisabled = Boolean(
        typeof data?.searchNotice === 'string' &&
          data.searchNotice.includes('tanpa pencarian web langsung')
      );
      const groundingUrls =
        Array.isArray(data?.groundingUrls) && data.groundingUrls.length > 0
          ? data.groundingUrls
          : searchDisabled
            ? extractReferenceUrls(data, rawText, false)
            : extractReferenceUrls(data, rawText, mode === 'search');
      const text =
        mode === 'search' && !searchDisabled
          ? appendReferencesIntoAnswerText(rawText, groundingUrls)
          : rawText;

      return {
        text,
        groundingUrls,
        providerId: 'google_gemini',
        modelUsed: data?.modelUsed || cleanModel,
        searchNotice: data?.searchNotice,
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
  const isSearchMode = mode === 'search';
  const candidates = [
    cleanModel,
    ...GEMINI_FALLBACK_MODELS.filter((m) => m !== cleanModel),
  ];

  const contents = history
    .filter((h) => h.content && h.content.trim().length > 0)
    .map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: h.content }],
    }));
  contents.push({ role: 'user', parts: [{ text: prompt }] });

  const executeDirectRest = async (targetModel: string, useSearchTool: boolean) => {
    const systemInstruction = getSystemInstructionForMode(mode, true, !isSearchMode || useSearchTool);
    const bodyPayload: Record<string, any> = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
    };
    if (useSearchTool && isSearchMode) {
      bodyPayload.tools = [{ google_search: {} }];
    }

    const res = await fetch(
      `${targetBase}/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`,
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

  let lastStatus = 500;
  let lastData: any = null;
  let sawQuotaError = false;

  // Pass 1: Try candidate models with requested mode (including google_search tool)
  for (const candidateModel of candidates) {
    const { res, parsed } = await executeDirectRest(candidateModel, isSearchMode);
    if (res.ok) {
      const rawText = extractOpenAiCompatibleText(parsed.data) || 'Maaf, model tidak mengembalikan teks jawaban.';
      const groundingUrls = extractReferenceUrls(parsed.data, rawText, isSearchMode);
      const text = isSearchMode ? appendReferencesIntoAnswerText(rawText, groundingUrls) : rawText;
      return {
        text,
        groundingUrls,
        providerId: 'google_gemini',
        modelUsed: candidateModel,
        searchNotice:
          candidateModel !== cleanModel
            ? `Model "${cleanModel}" sedang terkendala, otomatis beralih ke "${candidateModel}".`
            : undefined,
      };
    }

    lastStatus = res.status;
    lastData = parsed.data;
    const errMsg = String(parsed.data?.error?.message || parsed.data?.message || '');

    if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(errMsg)) {
      throw new Error(extractProviderErrorMessage(parsed.data, res.status));
    }

    if (res.status === 429 || /quota|rate.?limit|resource_exhausted/i.test(errMsg)) {
      sawQuotaError = true;
      continue;
    }

    if (res.status === 404 || /not found|not_found/i.test(errMsg)) {
      continue;
    }

    if (isSearchMode && (res.status === 400 || /tool|search|grounding/i.test(errMsg))) {
      break;
    }

    throw new Error(extractProviderErrorMessage(parsed.data, res.status));
  }

  // Pass 2 (Search mode fallback): Retry without google_search tool if grounding hit quota/400
  if (isSearchMode) {
    for (const candidateModel of candidates) {
      const { res, parsed } = await executeDirectRest(candidateModel, false);
      if (res.ok) {
        const rawText = extractOpenAiCompatibleText(parsed.data) || 'Maaf, model tidak mengembalikan teks jawaban.';
        const reason = sawQuotaError
          ? 'Kuota Google Search grounding sedang dibatasi (429)'
          : 'Fitur Google Search grounding tidak tersedia untuk model/kunci ini';
        const switchNote =
          candidateModel !== cleanModel
            ? ` dan model dialihkan dari "${cleanModel}" ke "${candidateModel}"`
            : '';
        return {
          text: rawText,
          groundingUrls: undefined,
          providerId: 'google_gemini',
          modelUsed: candidateModel,
          searchNotice: `${reason}${switchNote}. Jawaban ini dihasilkan tanpa pencarian web langsung.`,
        };
      }

      lastStatus = res.status;
      lastData = parsed.data;
      const errMsg = String(parsed.data?.error?.message || parsed.data?.message || '');
      if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(errMsg)) {
        throw new Error(extractProviderErrorMessage(parsed.data, res.status));
      }
      if (res.status === 429 || /quota|rate.?limit|resource_exhausted/i.test(errMsg)) {
        sawQuotaError = true;
        continue;
      }
      if (res.status === 404 || /not found|not_found/i.test(errMsg)) {
        continue;
      }
    }
  }

  if (sawQuotaError) {
    throw new Error(
      'Batas kuota / rate limit Google Gemini tercapai (429) pada semua model yang dicoba. Tunggu beberapa saat, periksa kuota akun Google AI Studio Anda, atau beralih ke provider lain (OpenRouter / Sumopod / NaraRouter / Maia Router) di menu Settings API.'
    );
  }

  throw new Error(extractProviderErrorMessage(lastData, lastStatus));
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
