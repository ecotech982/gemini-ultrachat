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

import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import { ChatMode, ProviderId } from "../types";
import {
  getActiveProviderConfig,
  extractProviderErrorMessage,
} from "./apiKeyStorage";
import {
  PROVIDERS,
  normalizeBaseUrl,
  isLocalhostUrl,
  isOpenAiCompatibleGeminiUrl,
  buildChatCompletionsUrl,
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
      return `${formattingGuide} Anda adalah asisten pencari informasi yang akurat. Berikan fakta terkini, terstruktur, dan jelas berdasarkan konteks yang tersedia.`;
    case 'study':
      return `${formattingGuide} Anda adalah tutor pendidikan yang sabar dan terstruktur. Jelaskan konsep dengan bahasa yang mudah dipahami, bertahap, beserta contoh konkret.`;
    case 'research':
      return `${formattingGuide} Anda adalah peneliti senior. Susun laporan riset komprehensif yang mencakup ringkasan eksekutif, analisis multi-perspektif, dan kesimpulan terstruktur.`;
    default:
      return `${formattingGuide} Anda adalah asisten AI yang cerdas, responsif, dan ringkas.`;
  }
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

  // Fallback for Anthropic-style proxy responses
  if (Array.isArray(data?.content)) {
    const text = data.content
      .filter((b: any) => b?.type === 'text' || typeof b?.text === 'string')
      .map((b: any) => b.text)
      .join('\n');
    if (text.trim()) return text;
  }

  // Fallback for Gemini-style proxy responses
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

const runNativeGemini = async (
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant'; content: string }[],
  apiKey: string,
  baseUrl: string,
  modelName: string
): Promise<ChatExecutionResult> => {
  const cleanBase = normalizeBaseUrl(baseUrl).replace(/\/(v1beta|v1)$/i, '');
  const isOfficialGoogle =
    !cleanBase ||
    cleanBase === 'https://generativelanguage.googleapis.com' ||
    cleanBase.startsWith('https://generativelanguage.googleapis.com/');

  const systemInstruction = getSystemInstructionForMode(mode, true);
  const contents = history
    .filter((h) => h.content && h.content.trim().length > 0)
    .map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: h.content }],
    }));
  contents.push({ role: 'user', parts: [{ text: prompt }] });

  const executeViaSdk = async (
    targetModel: string,
    useTools: boolean
  ): Promise<ChatExecutionResult> => {
    const ai = new GoogleGenAI(
      isOfficialGoogle
        ? { apiKey }
        : { apiKey, httpOptions: { baseUrl: cleanBase } }
    );

    const config: Record<string, any> = {
      systemInstruction,
    };
    if (useTools && mode === 'search') {
      config.tools = [{ googleSearch: {} }];
    }

    const response: GenerateContentResponse = await ai.models.generateContent({
      model: targetModel,
      contents: contents as any,
      config,
    });

    const text = response.text || 'Maaf, model tidak mengembalikan teks jawaban.';
    let groundingUrls: { uri: string; title: string }[] | undefined = undefined;
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;

    if (chunks) {
      const seenUris = new Set<string>();
      groundingUrls = chunks
        .filter((c: any) => {
          if (c.web && c.web.uri && !seenUris.has(c.web.uri)) {
            seenUris.add(c.web.uri);
            return true;
          }
          return false;
        })
        .map((c: any) => ({
          uri: c.web.uri,
          title: c.web.title || 'Referensi Terkait',
        }));
    }

    return {
      text,
      groundingUrls,
      providerId: 'google_gemini',
      modelUsed: targetModel,
    };
  };

  const executeViaProxy = async (
    targetModel: string,
    useTools: boolean
  ): Promise<ChatExecutionResult> => {
    const payload: Record<string, any> = {
      model: targetModel,
      contents,
      systemInstruction: { parts: [{ text: systemInstruction }] },
    };
    if (useTools && mode === 'search') {
      payload.tools = [{ googleSearch: {} }];
    }

    const res = await fetch('/api/proxy/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'google_gemini',
        baseUrl: cleanBase || 'https://generativelanguage.googleapis.com',
        apiKey,
        style: 'gemini',
        payload,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(extractProviderErrorMessage(data, res.status));
      err.status = res.status;
      throw err;
    }

    const text = extractOpenAiCompatibleText(data) || 'Maaf, model tidak mengembalikan teks jawaban.';
    return {
      text,
      providerId: 'google_gemini',
      modelUsed: targetModel,
    };
  };

  const runAttempt = async (targetModel: string, useTools: boolean) => {
    if (isLocalhostUrl(cleanBase)) {
      return executeViaSdk(targetModel, useTools);
    }
    try {
      return await executeViaSdk(targetModel, useTools);
    } catch (sdkErr: any) {
      const msg = String(sdkErr?.message || '');
      // If custom Gemini Base URL blocked by CORS in browser, transparently relay through server proxy
      if (!isOfficialGoogle && (/failed to fetch|networkerror|cors/i.test(msg) || sdkErr?.name === 'TypeError')) {
        return await executeViaProxy(targetModel, useTools);
      }
      throw sdkErr;
    }
  };

  try {
    return await runAttempt(modelName, mode === 'search');
  } catch (err: any) {
    const status = err?.status;
    const msg = String(err?.message || '');

    // Graceful retry if Google Search tool is unsupported on chosen model/proxy
    if (mode === 'search' && (status === 400 || /tool|search|grounding/i.test(msg))) {
      try {
        return await runAttempt(modelName, false);
      } catch (innerErr) {
        throw innerErr;
      }
    }

    // Graceful fallback if configured model returns 404 (e.g., AI Studio vs public Gemini key mismatch)
    if (status === 404 || /not found|not_found|is not found/i.test(msg)) {
      const fallbackModel =
        modelName === 'gemini-2.5-flash' ? 'gemini-4-hydrogen' : 'gemini-2.5-flash';
      try {
        return await runAttempt(fallbackModel, false);
      } catch {
        throw new Error(
          `Model "${modelName}" tidak ditemukan (404) pada Google Gemini. Buka menu Pengaturan API dan klik "Muat Model" untuk memilih model yang tersedia bagi kunci Anda.`
        );
      }
    }

    if (status === 400 || /API_KEY_INVALID|not valid/i.test(msg)) {
      throw new Error("Kunci API Google Gemini tidak valid. Silakan periksa kembali di menu Pengaturan API.");
    }
    if (status === 403 || /PERMISSION_DENIED/i.test(msg)) {
      throw new Error("Akses Google Gemini ditolak (403). Pastikan API Key Anda memiliki izin aktif.");
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
      throw new Error("Batas kuota Google Gemini tercapai (429). Coba lagi beberapa saat atau gunakan model/provider lain.");
    }

    throw err;
  }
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

  const payload = {
    model: modelName,
    messages,
    stream: false,
  };

  const callDirectFetch = async () => {
    const endpoint = buildChatCompletionsUrl(baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    if (providerId === 'openrouter') {
      headers['X-Title'] = 'Gemini Ultra Studio';
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  const callServerProxy = async () => {
    const res = await fetch('/api/proxy/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId,
        baseUrl,
        apiKey,
        style: 'openai',
        payload,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  let res: globalThis.Response;
  let data: any;

  if (isLocalhostUrl(baseUrl)) {
    ({ res, data } = await callDirectFetch());
  } else {
    try {
      ({ res, data } = await callServerProxy());
      // If running in static mode without Express backend, fallback to direct browser fetch
      if (res.status === 404 && !data?.error && !data?.choices) {
        ({ res, data } = await callDirectFetch());
      }
    } catch {
      ({ res, data } = await callDirectFetch());
    }
  }

  if (!res.ok) {
    throw new Error(extractProviderErrorMessage(data, res.status));
  }

  const text = extractOpenAiCompatibleText(data);
  if (!text) {
    throw new Error(
      `Provider ${PROVIDERS[providerId].name} merespons sukses tetapi tidak mengembalikan teks jawaban pada model "${modelName}".`
    );
  }

  return {
    text,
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
      `Base URL untuk ${meta.name} belum diatur. Silakan buka Pengaturan API untuk mengisi Base URL.`
    );
  }

  if (!modelName) {
    throw new GeminiApiKeyMissingError(
      `Nama Model AI Chat untuk ${meta.name} belum diatur. Silakan buka Pengaturan API untuk mengisi Model AI.`
    );
  }

  if (providerId !== 'custom_proxy' && !apiKey) {
    throw new GeminiApiKeyMissingError(
      `API Key untuk ${meta.name} belum diatur. Silakan masukkan API Key Anda melalui menu Pengaturan API.`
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
 * Backward-compatible alias used by App.tsx
 */
export const getGeminiResponse = sendAiChatMessage;
