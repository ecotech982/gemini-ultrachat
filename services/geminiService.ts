/**
 * Unified Multi-Provider AI Chat Service
 * Routes all 6 providers exclusively through internal backend proxy `POST /api/chat`.
 */

import { ChatMode, ProviderId } from '../types';
import {
  getActiveProviderConfig,
  extractProviderErrorMessage,
  callUnifiedChatProxy,
  hasServerGeminiKey,
  refreshServerGeminiStatus,
  safeParseResponse,
  isValidRelayResponse,
} from './apiKeyStorage';
import { PROVIDERS, normalizeBaseUrl } from './providers';
import { cleanAiResponseText } from './textFormatter';

export class GeminiApiKeyMissingError extends Error {
  constructor(message = 'Konfigurasi API Provider belum diatur.') {
    super(message);
    this.name = 'GeminiApiKeyMissingError';
  }
}

export interface ChatExecutionResult {
  text: string;
  groundingUrls?: { uri: string; title: string }[];
  providerId: ProviderId;
  modelUsed: string;
}

export interface SendAiChatOptions {
  stream?: boolean;
  onChunk?: (delta: string, accumulated: string) => void;
}

const getSystemInstructionForMode = (mode: ChatMode): string => {
  const formattingGuide =
    'Gunakan bahasa Indonesia yang profesional, sopan, lugas, dan mudah dipahami sesuai konteks percakapan (atau ikuti bahasa prompt pengguna jika berbeda). ATURAN WAJIB FORMAT: Dilarang keras menggunakan simbol format AI atau Markdown apa pun seperti tanda pagar (#), bintang (*), tanda petik tunggal (\'), backtick (`), garis bawah (_), tilde (~), tanda kutip miring, panah (>), garis pemisah (---), simbol bullet (- atau •), maupun tanda kurung siku ([]) untuk memformat teks. Susun jawaban hanya dalam paragraf yang rapi dengan spasi antar baris yang jelas. Jika perlu membuat daftar poin, gunakan penomoran angka sederhana seperti 1., 2., 3. dan akhiri judul bagian dengan tanda titik dua (:).';

  switch (mode) {
    case 'thinking':
      return `${formattingGuide} Peran Anda adalah analis strategis dan ahli logika profesional. Berikan penalaran mendalam yang sistematis, terstruktur, objektif, dan tajam sebelum menyampaikan kesimpulan yang jelas.`;
    case 'search':
      return `${formattingGuide} Peran Anda adalah asisten riset dan pencarian web profesional. Jawab berdasarkan informasi faktual dan terkini. Di bagian akhir jawaban, buat bagian bertajuk Sumber Referensi: lalu cantumkan tautan website resmi dalam format penomoran sederhana seperti 1. Nama Website: https://alamat-website tanpa tanda kurung siku atau simbol lainnya.`;
    case 'study':
      return `${formattingGuide} Peran Anda adalah pendidik dan tutor akademik profesional. Jelaskan konsep secara bertahap, runtut, sabar, dan komunikatif dengan contoh nyata yang mudah dipahami.`;
    case 'research':
      return `${formattingGuide} Peran Anda adalah peneliti senior profesional. Susun laporan terstruktur yang mencakup ringkasan eksekutif, analisis mendalam dari berbagai sudut pandang, implikasi utama, serta kesimpulan yang terukur.`;
    default:
      return `${formattingGuide} Peran Anda adalah asisten AI profesional yang cerdas, responsif, jelas, dan langsung ke inti permasalahan.`;
  }
};

const isExcludedReferenceUrl = (url: URL): boolean => {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host === 'example.com' || host.endsWith('.example.com')) return true;
  if (
    host === 'aistudio.google.com' &&
    (path.includes('/rate-limit') || path.includes('/docs/rate-limits'))
  ) {
    return true;
  }
  return false;
};

const cleanExtractedUrl = (raw: string): string | null => {
  const trimmed = raw.trim().replace(/[),.;:!?\]}>'"]+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (isExcludedReferenceUrl(parsed)) return null;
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

  if (Array.isArray(data?.groundingUrls)) {
    for (const item of data.groundingUrls) {
      if (item?.uri) pushLink(item.uri, item.title);
    }
  }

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

  if (Array.isArray(data?.citations)) {
    for (const c of data.citations) {
      if (typeof c === 'string') pushLink(c);
      else if (c && typeof c === 'object') pushLink(c.url || c.uri || c.link, c.title || c.name);
    }
  }

  for (const field of ['sources', 'references', 'web_results']) {
    const arr = data?.[field];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (typeof item === 'string') pushLink(item);
        else if (item && typeof item === 'object') {
          pushLink(item.url || item.uri || item.link, item.title || item.name);
        }
      }
    }
  }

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
      if (mainText.trim()) return mainText;
      if (typeof reasoning === 'string' && reasoning.trim()) return reasoning;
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
    .map((link, idx) => {
      const cleanTitle = cleanAiResponseText(link.title || 'Sumber Referensi');
      return `${idx + 1}. ${cleanTitle}: ${link.uri}`;
    })
    .join('\n');
  return `${text.trimEnd()}\n\nSumber Referensi:\n${refLines}`;
};

const readSseStream = async (
  res: globalThis.Response,
  fallbackModel: string,
  onChunk?: (delta: string, accumulated: string) => void
): Promise<{ text: string; modelUsed: string; annotations: any[]; citations: any[] }> => {
  if (!res.body) {
    throw new Error('Stream respons dari server kosong.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let modelUsed = fallbackModel;
  const annotations: any[] = [];
  const citations: any[] = [];

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    try {
      const chunk = JSON.parse(dataStr);
      if (chunk?.error?.message) {
        throw new Error(extractProviderErrorMessage(chunk, chunk?.error?.status || 500));
      }
      if (chunk?.model) modelUsed = String(chunk.model);
      const deltaObj = chunk?.choices?.[0]?.delta;
      const deltaContent =
        typeof deltaObj?.content === 'string'
          ? deltaObj.content
          : typeof chunk?.choices?.[0]?.message?.content === 'string'
            ? chunk.choices[0].message.content
            : typeof chunk?.choices?.[0]?.text === 'string'
              ? chunk.choices[0].text
              : '';

      if (Array.isArray(deltaObj?.annotations)) {
        annotations.push(...deltaObj.annotations);
      }
      if (Array.isArray(chunk?.citations)) {
        citations.push(...chunk.citations);
      }

      if (deltaContent) {
        accumulated += deltaContent;
        onChunk?.(deltaContent, cleanAiResponseText(accumulated));
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('JSON')) {
        throw err;
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  return { text: accumulated, modelUsed, annotations, citations };
};

export const sendAiChatMessage = async (
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant'; content: string }[],
  options?: SendAiChatOptions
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

  const systemInstruction = getSystemInstructionForMode(mode);
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemInstruction },
    ...history
      .filter((h) => h.content && h.content.trim().length > 0)
      .map((h) => ({
        role: h.role,
        content: h.content,
      })),
    { role: 'user', content: prompt },
  ];

  const shouldStream = Boolean(options?.stream) && mode !== 'search';
  const plugins =
    mode === 'search' && providerId === 'openrouter'
      ? [{ id: 'web', max_results: 5 }]
      : undefined;

  let res: globalThis.Response;
  try {
    res = await callUnifiedChatProxy({
      providerId,
      baseUrl,
      apiKey,
      model: modelName,
      messages,
      stream: shouldStream,
      mode,
      plugins,
    });
  } catch (err: any) {
    throw new Error(extractProviderErrorMessage(err?.message ? { message: err.message } : err, 502));
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (res.ok && shouldStream && contentType.includes('text/event-stream') && res.body) {
    const streamed = await readSseStream(res, modelName, options?.onChunk);
    if (!streamed.text.trim()) {
      throw new Error(
        `Provider ${meta.name} mengembalikan stream kosong pada model "${modelName}".`
      );
    }
    const syntheticData = {
      choices: [{ message: { annotations: streamed.annotations } }],
      citations: streamed.citations,
    };
    const groundingUrls = extractReferenceUrls(syntheticData, streamed.text, false);
    return {
      text: cleanAiResponseText(streamed.text),
      groundingUrls,
      providerId,
      modelUsed: streamed.modelUsed,
    };
  }

  const parsed = await safeParseResponse(res);
  if (!isValidRelayResponse(res, parsed)) {
    throw new Error(
      'Server proxy /api/chat tidak mengembalikan respons JSON valid. Pastikan server backend aktif.'
    );
  }

  if (!res.ok) {
    throw new Error(extractProviderErrorMessage(parsed.data, res.status));
  }

  const data = parsed.data || {};
  const rawText = extractOpenAiCompatibleText(data);
  if (!rawText) {
    throw new Error(
      `Provider ${meta.name} merespons sukses tetapi tidak mengembalikan teks jawaban pada model "${modelName}".`
    );
  }

  const groundingUrls = extractReferenceUrls(data, rawText, mode === 'search');
  const cleanedText = cleanAiResponseText(rawText);
  const text =
    mode === 'search' ? appendReferencesIntoAnswerText(cleanedText, groundingUrls) : cleanedText;

  return {
    text,
    groundingUrls,
    providerId,
    modelUsed: data?.model || modelName,
  };
};

export const getGeminiResponse = sendAiChatMessage;
