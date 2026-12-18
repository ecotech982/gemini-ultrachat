import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const hasDistBuild = fs.existsSync(path.join(distDir, 'index.html'));
const isRunningTsx =
  process.env.npm_lifecycle_event === 'dev' ||
  process.execArgv.some((arg) => arg.includes('tsx')) ||
  process.argv.some((arg) => arg.includes('tsx'));
const isProd =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start' ||
  (hasDistBuild && !isRunningTsx);

const getServerGeminiKey = (): string => {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!raw || raw === 'PLACEHOLDER_API_KEY') return '';
  return raw;
};

const GEMINI_FALLBACK_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
];

const getGeminiCandidateModels = (requestedModel: string): string[] => {
  const clean = (requestedModel || 'gemini-helium').trim().replace(/^models\//, '');
  return [clean, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== clean)];
};

const isGeminiAuthError = (status: number, msg: string): boolean =>
  status === 401 ||
  status === 403 ||
  /API_KEY_INVALID|invalid api key|PERMISSION_DENIED|not valid/i.test(msg);

const isGeminiQuotaError = (status: number, msg: string): boolean =>
  status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);

const isGeminiNotFoundError = (status: number, msg: string): boolean =>
  status === 404 || /not found|not_found|is not found|no longer available/i.test(msg);

const getGeminiSystemInstruction = (mode: string, allowWebSearchPrompt: boolean = true): string => {
  const formattingGuide =
    'Gunakan struktur paragraf yang rapi, jelas, dan spasi antar baris yang nyaman dibaca. Jika memberikan daftar, gunakan penomoran angka 1, 2, 3.';
  switch (mode) {
    case 'thinking':
      return `${formattingGuide} Anda adalah ahli logika dan analisis mendalam. Uraikan langkah penalaran secara sistematis, tajam, dan koheren sebelum menarik kesimpulan.`;
    case 'search':
      return allowWebSearchPrompt
        ? `${formattingGuide} Anda adalah asisten pencarian web yang akurat. Jawab prompt pengguna dengan informasi terkini dan faktual berdasarkan hasil pencarian, serta sertakan tautan sumber website referensi dalam format Markdown [Judul Website](https://...) bila tersedia.`
        : `${formattingGuide} Anda adalah asisten informasi yang akurat. Jawab pertanyaan pengguna dengan jelas dan faktual berdasarkan pengetahuan yang tersedia. Jangan membuat atau mengarang URL website palsu.`;
    case 'study':
      return `${formattingGuide} Anda adalah tutor pendidikan yang sabar dan terstruktur. Jelaskan konsep dengan bahasa yang mudah dipahami, bertahap, beserta contoh konkret.`;
    case 'research':
      return `${formattingGuide} Anda adalah peneliti senior. Susun laporan riset komprehensif yang mencakup ringkasan eksekutif, analisis multi-perspektif, dan kesimpulan terstruktur.`;
    default:
      return `${formattingGuide} Anda adalah asisten AI yang cerdas, responsif, dan ringkas.`;
  }
};

const createServerGeminiClient = (apiKey: string, baseUrl?: string): GoogleGenAI => {
  const cleanBase = normalizeBaseUrl(baseUrl || '').replace(/\/(v1beta|v1)(\/models)?$/i, '');
  const isOfficialGoogle =
    !cleanBase ||
    cleanBase === 'https://generativelanguage.googleapis.com' ||
    cleanBase.startsWith('https://generativelanguage.googleapis.com/');

  const httpOptions: { baseUrl?: string; headers: Record<string, string> } = {
    headers: { 'User-Agent': 'aistudio-build' },
  };
  if (!isOfficialGoogle && cleanBase) {
    httpOptions.baseUrl = cleanBase;
  }

  return new GoogleGenAI({ apiKey, httpOptions });
};

const extractGeminiErrorMessage = (err: any): { status: number; message: string } => {
  const status = typeof err?.status === 'number' ? err.status : 500;
  let message = String(err?.message || 'Gagal menghubungi layanan Google Gemini.');
  if (message.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(message);
      if (parsed?.error?.message) {
        message = String(parsed.error.message);
      }
    } catch {
      // keep original message
    }
  }
  return { status, message };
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

const resolveGroundingRedirect = async (uri: string): Promise<string> => {
  if (!uri.includes('vertexaisearch.cloud.google.com/grounding-api-redirect')) {
    return uri;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const resp = await fetch(uri, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': 'aistudio-build' },
    });
    const loc = resp.headers.get('location');
    if (loc) {
      const cleaned = cleanExtractedUrl(loc);
      if (cleaned) return cleaned;
    }
    if (resp.status === 405 || resp.status === 501) {
      const followResp = await fetch(uri, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'aistudio-build' },
      });
      const finalUrl = cleanExtractedUrl(followResp.url);
      if (finalUrl && !finalUrl.includes('vertexaisearch.cloud.google.com')) {
        return finalUrl;
      }
    }
  } catch {
    // Keep original URI if redirect resolution fails or times out
  } finally {
    clearTimeout(timer);
  }
  return uri;
};

const extractGeminiGroundingUrls = async (
  candidate: any,
  text: string,
  includeTextFallback: boolean
): Promise<{ uri: string; title: string }[] | undefined> => {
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

  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (Array.isArray(chunks)) {
    for (const c of chunks) {
      if (c?.web?.uri) {
        pushLink(c.web.uri, c.web.title);
      } else if (c?.retrievedContext?.uri) {
        pushLink(c.retrievedContext.uri, c.retrievedContext.title);
      }
    }
  }

  const citationSources = candidate?.citationMetadata?.citationSources;
  if (Array.isArray(citationSources)) {
    for (const s of citationSources) {
      if (s?.uri) {
        pushLink(s.uri, s.title);
      }
    }
  }

  if (includeTextFallback && text) {
    const mdRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = mdRegex.exec(text)) !== null) {
      pushLink(match[2], match[1]);
    }
    const bareRegex = /(https?:\/\/[^\s<>()[\]"']+)/g;
    while ((match = bareRegex.exec(text)) !== null) {
      pushLink(match[1]);
    }
  }

  if (results.length === 0) return undefined;

  const resolved = await Promise.all(
    results.map(async (item) => {
      const resolvedUri = await resolveGroundingRedirect(item.uri);
      let title = item.title;
      if (
        title.includes('vertexaisearch.cloud.google.com') ||
        title === 'Referensi Terkait'
      ) {
        try {
          title = new URL(resolvedUri).hostname.replace(/^www\./, '');
        } catch {
          // keep title
        }
      }
      return { uri: resolvedUri, title };
    })
  );

  // Deduplicate after redirect resolution
  const deduped: { uri: string; title: string }[] = [];
  const finalSeen = new Set<string>();
  for (const item of resolved) {
    if (finalSeen.has(item.uri)) continue;
    finalSeen.add(item.uri);
    deduped.push(item);
  }

  return deduped.length > 0 ? deduped : undefined;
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

const normalizeBaseUrl = (rawUrl: string): string => {
  let trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    const isLocal =
      trimmed.startsWith('localhost') ||
      trimmed.startsWith('127.0.0.1') ||
      trimmed.startsWith('192.168.') ||
      trimmed.startsWith('10.') ||
      trimmed.startsWith('0.0.0.0');
    trimmed = `${isLocal ? 'http' : 'https'}://${trimmed}`;
  }
  if (/^https?:\/\/(eu\.)?openrouter\.ai\/api$/i.test(trimmed)) {
    trimmed = `${trimmed}/v1`;
  }
  return trimmed;
};

const validateTargetUrl = (rawUrl: string): { valid: boolean; url?: URL; error?: string } => {
  try {
    const normalized = normalizeBaseUrl(rawUrl);
    if (!normalized) {
      return { valid: false, error: 'Base URL tidak boleh kosong.' };
    }
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Base URL harus menggunakan protokol http:// atau https://.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal')
    ) {
      return { valid: false, error: 'Host Base URL tidak diizinkan.' };
    }
    return { valid: true, url: parsed };
  } catch {
    return { valid: false, error: 'Format Base URL tidak valid.' };
  }
};

const buildHeaders = (
  providerId: string,
  apiKey: string,
  authMode: 'bearer' | 'gemini' = 'bearer'
): Record<string, string> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    // Standard non-browser User-Agent avoids Cloudflare WAF blocks (e.g. Maia Router)
    'User-Agent': 'curl/8.7.1',
  };

  if (apiKey && apiKey.trim()) {
    if (authMode === 'gemini') {
      headers['x-goog-api-key'] = apiKey.trim();
    } else {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }
  }

  if (providerId === 'openrouter') {
    headers['HTTP-Referer'] = 'https://gemini-ultra-studio.local';
    headers['X-Title'] = 'Gemini Ultra Studio';
  }

  return headers;
};

const parseUpstreamResponse = async (upstreamRes: globalThis.Response) => {
  const contentType = upstreamRes.headers.get('content-type') || '';
  const rawText = await upstreamRes.text();

  if (!rawText) {
    return { isJson: false, data: null, rawText: '' };
  }

  if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
    try {
      return { isJson: true, data: JSON.parse(rawText), rawText };
    } catch {
      // Fall through to SSE or plain text handling
    }
  }

  if (rawText.includes('data:')) {
    const lines = rawText.split('\n');
    let assembled = '';
    let lastModel = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      try {
        const chunk = JSON.parse(jsonStr);
        if (chunk.model) lastModel = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
        if (typeof delta === 'string') {
          assembled += delta;
        }
      } catch {
        // ignore partial SSE line
      }
    }
    if (assembled) {
      return {
        isJson: true,
        data: {
          model: lastModel,
          choices: [{ message: { role: 'assistant', content: assembled } }],
        },
        rawText,
      };
    }
  }

  return { isJson: false, data: null, rawText };
};

const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs = 90000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err: any = new Error(timeoutMessage);
          err.status = 504;
          err.name = 'AbortError';
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

async function startServer() {
  const app = express();

  // Ensure /api/* routes handle CORS/preflight cleanly and always advertise relay header
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.json({ ok: true });
  });

  app.get('/api/gemini/status', (_req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.json({ hasServerKey: Boolean(getServerGeminiKey()) });
  });

  /**
   * Server-side Google Gemini generation via @google/genai SDK.
   */
  app.post('/api/gemini/generate', async (req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    try {
      const { prompt, mode = 'normal', history = [], model, baseUrl, apiKey } = req.body as {
        prompt?: string;
        mode?: string;
        history?: { role: 'user' | 'assistant'; content: string }[];
        model?: string;
        baseUrl?: string;
        apiKey?: string;
      };

      const effectiveKey = (apiKey || '').trim() || getServerGeminiKey();
      if (!effectiveKey) {
        res.status(401).json({
          error: {
            message: 'API Key untuk Google Gemini belum diatur. Silakan masukkan API Key di Settings API atau konfigurasikan GEMINI_API_KEY di server.',
          },
        });
        return;
      }

      if (baseUrl && baseUrl.trim()) {
        const check = validateTargetUrl(baseUrl);
        if (!check.valid) {
          res.status(400).json({ error: { message: check.error || 'Base URL tidak valid.' } });
          return;
        }
      }

      const trimmedPrompt = (prompt || '').trim();
      if (!trimmedPrompt) {
        res.status(400).json({ error: { message: 'Prompt tidak boleh kosong.' } });
        return;
      }

      const cleanModel = (model || 'gemini-helium').trim().replace(/^models\//, '');
      const candidates = getGeminiCandidateModels(cleanModel);
      const contents = (Array.isArray(history) ? history : [])
        .filter((h) => h && typeof h.content === 'string' && h.content.trim().length > 0)
        .map((h) => ({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: h.content }],
        }));
      contents.push({ role: 'user', parts: [{ text: trimmedPrompt }] });

      const ai = createServerGeminiClient(effectiveKey, baseUrl);

      const executeOnce = async (targetModel: string, useTools: boolean) => {
        const systemInstruction = getGeminiSystemInstruction(mode, mode !== 'search' || useTools);
        const config: Record<string, unknown> = { systemInstruction };
        if (useTools && mode === 'search') {
          config.tools = [{ googleSearch: {} }];
        }

        const response: GenerateContentResponse = await withTimeout(
          ai.models.generateContent({
            model: targetModel,
            contents: contents as any,
            config: config as any,
          }),
          90000,
          'Permintaan ke Google Gemini melebihi batas waktu (90 detik).'
        );

        const rawText = response.text || 'Maaf, model tidak mengembalikan teks jawaban.';
        const groundingUrls = await extractGeminiGroundingUrls(
          response.candidates?.[0],
          rawText,
          mode === 'search' && useTools
        );
        const text =
          mode === 'search' && useTools
            ? appendReferencesIntoAnswerText(rawText, groundingUrls)
            : rawText;

        return {
          text,
          groundingUrls,
          providerId: 'google_gemini',
          modelUsed: targetModel,
        };
      };

      const isSearchMode = mode === 'search';
      let lastStatus = 500;
      let lastMessage = 'Gagal memproses permintaan Google Gemini.';
      let sawQuotaError = false;
      let sawNotFoundOnly = true;

      // Pass 1: Try candidate models with requested mode (including googleSearch when mode === 'search')
      for (const candidateModel of candidates) {
        try {
          const result = await executeOnce(candidateModel, isSearchMode);
          const notices: string[] = [];
          if (candidateModel !== cleanModel) {
            notices.push(`Model "${cleanModel}" sedang terkendala, otomatis beralih ke "${candidateModel}".`);
          }
          res.json({
            ...result,
            searchNotice: notices.length > 0 ? notices.join(' ') : undefined,
          });
          return;
        } catch (err: any) {
          const { status, message: msg } = extractGeminiErrorMessage(err);
          lastStatus = status;
          lastMessage = msg;

          if (isGeminiAuthError(status, msg)) {
            res.status(status === 403 ? 403 : status === 401 ? 401 : 400).json({
              error: {
                message:
                  status === 403 || /PERMISSION_DENIED/i.test(msg)
                    ? 'Akses Google Gemini ditolak (403). Pastikan API Key Anda memiliki izin aktif.'
                    : 'Kunci API Google Gemini tidak valid. Silakan periksa kembali di menu Settings API.',
              },
            });
            return;
          }

          if (isGeminiQuotaError(status, msg)) {
            sawQuotaError = true;
            sawNotFoundOnly = false;
            continue;
          }

          if (isGeminiNotFoundError(status, msg)) {
            continue;
          }

          sawNotFoundOnly = false;
          // If search tool itself is rejected with 400, break to Pass 2 (no search tool)
          if (isSearchMode && (status === 400 || /tool|search|grounding/i.test(msg))) {
            break;
          }

          res.status(status >= 400 && status < 600 ? status : 500).json({
            error: { message: msg || 'Gagal memproses permintaan Google Gemini.' },
          });
          return;
        }
      }

      // Pass 2 (Search mode fallback): If googleSearch grounding hit 429/400 across all candidates,
      // retry without googleSearch tool so user still receives a helpful answer without fabricated links.
      if (isSearchMode) {
        for (const candidateModel of candidates) {
          try {
            const result = await executeOnce(candidateModel, false);
            const reason = sawQuotaError
              ? 'Kuota Google Search grounding sedang dibatasi (429)'
              : 'Fitur Google Search grounding tidak tersedia untuk model/kunci ini';
            const switchNote =
              candidateModel !== cleanModel
                ? ` dan model dialihkan dari "${cleanModel}" ke "${candidateModel}"`
                : '';
            res.json({
              ...result,
              groundingUrls: undefined,
              searchNotice: `${reason}${switchNote}. Jawaban ini dihasilkan tanpa pencarian web langsung.`,
            });
            return;
          } catch (err: any) {
            const { status, message: msg } = extractGeminiErrorMessage(err);
            lastStatus = status;
            lastMessage = msg;
            if (isGeminiAuthError(status, msg)) {
              res.status(status === 403 ? 403 : 401).json({
                error: {
                  message:
                    status === 403
                      ? 'Akses Google Gemini ditolak (403). Pastikan API Key Anda memiliki izin aktif.'
                      : 'Kunci API Google Gemini tidak valid. Silakan periksa kembali di menu Settings API.',
                },
              });
              return;
            }
            if (isGeminiQuotaError(status, msg)) {
              sawQuotaError = true;
              continue;
            }
            if (isGeminiNotFoundError(status, msg)) {
              continue;
            }
          }
        }
      }

      if (sawQuotaError || isGeminiQuotaError(lastStatus, lastMessage)) {
        res.status(429).json({
          error: {
            message:
              'Batas kuota / rate limit Google Gemini tercapai (429) pada semua model yang dicoba. Tunggu beberapa saat, periksa kuota akun Google AI Studio Anda, atau beralih ke provider lain (OpenRouter / Sumopod / NaraRouter / Maia Router) di menu Settings API.',
          },
        });
        return;
      }

      if (sawNotFoundOnly || isGeminiNotFoundError(lastStatus, lastMessage)) {
        res.status(404).json({
          error: {
            message: `Model "${cleanModel}" tidak ditemukan (404) pada Google Gemini. Buka menu Settings API dan klik "Muat Daftar Model" untuk memilih model yang tersedia bagi kunci Anda.`,
          },
        });
        return;
      }

      res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 500).json({
        error: { message: lastMessage || 'Gagal memproses permintaan Google Gemini.' },
      });
    } catch (err: any) {
      res.status(502).json({
        error: { message: err?.message || 'Gagal menghubungi layanan Google Gemini.' },
      });
    }
  });

  /**
   * Server-side Google Gemini connection test via @google/genai SDK.
   */
  app.post('/api/gemini/test', async (req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    try {
      const { baseUrl, model, apiKey } = req.body as {
        baseUrl?: string;
        model?: string;
        apiKey?: string;
      };

      const effectiveKey = (apiKey || '').trim() || getServerGeminiKey();
      if (!effectiveKey) {
        res.status(400).json({ error: { message: 'API Key tidak boleh kosong.' } });
        return;
      }

      if (baseUrl && baseUrl.trim()) {
        const check = validateTargetUrl(baseUrl);
        if (!check.valid) {
          res.status(400).json({ error: { message: check.error || 'Base URL tidak valid.' } });
          return;
        }
      }

      const cleanModel = (model || 'gemini-helium').trim().replace(/^models\//, '');
      const candidates = getGeminiCandidateModels(cleanModel);
      const ai = createServerGeminiClient(effectiveKey, baseUrl);

      let lastStatus = 502;
      let lastMessage = 'Gagal menghubungi Google Gemini.';
      let sawQuotaError = false;

      for (const candidateModel of candidates) {
        try {
          await withTimeout(
            ai.models.generateContent({
              model: candidateModel,
              contents: 'Ping test. Balas hanya dengan kata: OK',
            }),
            20000,
            'Uji koneksi ke Google Gemini melebihi batas waktu (20 detik). Periksa Base URL atau jaringan.'
          );

          const switched = candidateModel !== cleanModel;
          res.json({
            success: true,
            switchedFrom: switched ? cleanModel : undefined,
            message: switched
              ? `Model "${cleanModel}" sedang terkena batas kuota/tidak tersedia. Otomatis beralih ke "${candidateModel}" — koneksi berhasil & pengaturan siap digunakan!`
              : 'Koneksi ke Google Gemini berhasil! Pengaturan telah siap digunakan.',
            model: candidateModel,
          });
          return;
        } catch (err: any) {
          const { status, message } = extractGeminiErrorMessage(err);
          lastStatus = status;
          lastMessage = message;

          if (isGeminiAuthError(status, message)) {
            res.status(status === 403 ? 403 : 401).json({
              error: {
                message:
                  status === 403 || /PERMISSION_DENIED/i.test(message)
                    ? 'Akses Google Gemini ditolak (403). Pastikan API Key Anda memiliki izin aktif.'
                    : 'Kunci API Google Gemini tidak valid. Silakan periksa kembali API Key Anda.',
              },
            });
            return;
          }

          if (isGeminiQuotaError(status, message)) {
            sawQuotaError = true;
            continue;
          }

          if (isGeminiNotFoundError(status, message)) {
            continue;
          }

          break;
        }
      }

      if (sawQuotaError || isGeminiQuotaError(lastStatus, lastMessage)) {
        res.status(429).json({
          error: {
            message:
              'Batas kuota / rate limit Google Gemini tercapai (429) pada semua model yang dicoba. Tunggu beberapa saat, periksa kuota akun Google AI Studio Anda, atau gunakan provider lain (OpenRouter / Sumopod / NaraRouter / Maia Router).',
          },
        });
        return;
      }

      res.status(lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502).json({
        error: { message: lastMessage },
      });
    } catch (err: any) {
      const { status, message } = extractGeminiErrorMessage(err);
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: { message },
      });
    }
  });

  /**
   * Transparent AI Chat Relay for OpenRouter, Sumopod, NaraRouter, Maia Router,
   * Custom Proxy, and Google Gemini requests.
   */
  app.post('/api/proxy/chat', async (req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    try {
      const { providerId, baseUrl, apiKey, payload, style } = req.body as {
        providerId?: string;
        baseUrl?: string;
        apiKey?: string;
        payload?: Record<string, unknown>;
        style?: 'openai' | 'gemini';
      };

      const check = validateTargetUrl(baseUrl || '');
      if (!check.valid || !check.url) {
        res.status(400).json({ error: { message: check.error || 'Base URL tidak valid.' } });
        return;
      }

      const normalizedBase = normalizeBaseUrl(baseUrl || '');
      const effectiveApiKey =
        (apiKey || '').trim() || (providerId === 'google_gemini' ? getServerGeminiKey() : '');

      if (style === 'gemini') {
        const model = String(payload?.model || 'gemini-2.5-flash').replace(/^models\//, '');
        const cleanGeminiBase = normalizedBase.replace(/\/(v1beta|v1)(\/models)?$/i, '');
        const targetUrl = `${cleanGeminiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        const geminiPayload = { ...(payload || {}) };
        delete geminiPayload.model;

        const upstreamRes = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers: buildHeaders(providerId || 'google_gemini', effectiveApiKey, 'gemini'),
          body: JSON.stringify(geminiPayload),
        });

        const parsed = await parseUpstreamResponse(upstreamRes);
        if (parsed.isJson && parsed.data) {
          res.status(upstreamRes.status).json(parsed.data);
          return;
        }
        res.status(upstreamRes.status).json({
          error: {
            message: parsed.rawText?.slice(0, 500) || `HTTP ${upstreamRes.status} dari endpoint Gemini`,
          },
        });
        return;
      }

      const buildEndpoint = (base: string) => {
        if (base.toLowerCase().endsWith('/chat/completions')) return base;
        if (base.toLowerCase().endsWith('/models')) return base.replace(/\/models$/i, '/chat/completions');
        return `${base}/chat/completions`;
      };

      let targetUrl = buildEndpoint(normalizedBase);
      let currentPayload: Record<string, unknown> = { ...(payload || {}) };
      const headers = buildHeaders(providerId || 'custom_proxy', effectiveApiKey, 'bearer');

      let upstreamRes = await fetchWithTimeout(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(currentPayload),
      });

      // Auto-retry with /v1/chat/completions if user omitted /v1 in Base URL
      if (
        upstreamRes.status === 404 &&
        !normalizedBase.toLowerCase().includes('/v1') &&
        !normalizedBase.toLowerCase().endsWith('/chat/completions')
      ) {
        targetUrl = `${normalizedBase}/v1/chat/completions`;
        const retryRes = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(currentPayload),
        });
        if (retryRes.status !== 404) {
          upstreamRes = retryRes;
        }
      }

      // If model/gateway rejects plugins (e.g. web search plugin), retry cleanly without plugins
      if ((upstreamRes.status === 400 || upstreamRes.status === 422) && currentPayload.plugins !== undefined) {
        const cloned = { ...currentPayload };
        delete cloned.plugins;
        const retryNoPlugins = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(cloned),
        });
        if (retryNoPlugins.ok || retryNoPlugins.status !== 404) {
          currentPayload = cloned;
          upstreamRes = retryNoPlugins;
        }
      }

      // If model rejects max_tokens (e.g. o1/o3/reasoning models), retry without max_tokens
      if (upstreamRes.status === 400 && currentPayload.max_tokens !== undefined) {
        const cloned = { ...currentPayload };
        delete cloned.max_tokens;
        const retryNoMax = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(cloned),
        });
        if (retryNoMax.ok) {
          upstreamRes = retryNoMax;
        } else {
          upstreamRes = retryNoMax;
        }
      }

      // If OpenRouter returns 402 (credits / max_tokens too large), retry with bounded max_tokens
      if (upstreamRes.status === 402 && currentPayload.max_tokens === undefined) {
        const retryBounded = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...currentPayload, max_tokens: 1024 }),
        });
        upstreamRes = retryBounded;
      }

      const parsed = await parseUpstreamResponse(upstreamRes);
      if (parsed.isJson && parsed.data) {
        res.status(upstreamRes.status).json(parsed.data);
        return;
      }

      res.status(upstreamRes.status).json({
        error: {
          message:
            parsed.rawText?.slice(0, 500) ||
            `Upstream server mengembalikan status HTTP ${upstreamRes.status}.`,
        },
      });
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      res.status(502).json({
        error: {
          message: isAbort
            ? 'Permintaan ke provider AI melebihi batas waktu (timeout 90 detik).'
            : err?.message || 'Gagal menghubungi server provider AI.',
        },
      });
    }
  });

  /**
   * Fetch available model list from any of the 6 providers.
   */
  app.post('/api/proxy/models', async (req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    try {
      const { providerId, baseUrl, apiKey, style } = req.body as {
        providerId?: string;
        baseUrl?: string;
        apiKey?: string;
        style?: 'openai' | 'gemini';
      };

      const check = validateTargetUrl(baseUrl || '');
      if (!check.valid) {
        res.status(400).json({ error: { message: check.error || 'Base URL tidak valid.' } });
        return;
      }

      const normalizedBase = normalizeBaseUrl(baseUrl || '');
      const effectiveApiKey =
        (apiKey || '').trim() || (providerId === 'google_gemini' ? getServerGeminiKey() : '');

      if (style === 'gemini') {
        const cleanGeminiBase = normalizedBase.replace(/\/(v1beta|v1)(\/models)?$/i, '');
        const targetUrl = `${cleanGeminiBase}/v1beta/models?key=${encodeURIComponent(effectiveApiKey)}`;
        const upstreamRes = await fetchWithTimeout(
          targetUrl,
          {
            method: 'GET',
            headers: { Accept: 'application/json', 'User-Agent': 'aistudio-build' },
          },
          20000
        );
        const parsed = await parseUpstreamResponse(upstreamRes);
        if (!upstreamRes.ok) {
          res.status(upstreamRes.status).json(
            parsed.data || { error: { message: parsed.rawText?.slice(0, 300) || 'Gagal memuat model Gemini.' } }
          );
          return;
        }
        const rawModels: any[] = Array.isArray(parsed.data?.models) ? parsed.data.models : [];
        const models = rawModels
          .filter((m) =>
            Array.isArray(m.supportedGenerationMethods)
              ? m.supportedGenerationMethods.includes('generateContent')
              : true
          )
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter(Boolean);
        res.json({ models });
        return;
      }

      const buildModelsEndpoint = (base: string) => {
        if (base.toLowerCase().endsWith('/chat/completions')) {
          return base.replace(/\/chat\/completions$/i, '/models');
        }
        if (base.toLowerCase().endsWith('/models')) {
          return base;
        }
        return `${base}/models`;
      };

      const headers = buildHeaders(providerId || 'custom_proxy', effectiveApiKey, 'bearer');
      let upstreamRes = await fetchWithTimeout(buildModelsEndpoint(normalizedBase), { method: 'GET', headers }, 20000);

      if (
        upstreamRes.status === 404 &&
        !normalizedBase.toLowerCase().includes('/v1') &&
        !normalizedBase.toLowerCase().endsWith('/models')
      ) {
        upstreamRes = await fetchWithTimeout(`${normalizedBase}/v1/models`, { method: 'GET', headers }, 20000);
      }

      const parsed = await parseUpstreamResponse(upstreamRes);
      if (!upstreamRes.ok) {
        res.status(upstreamRes.status).json(
          parsed.data || { error: { message: parsed.rawText?.slice(0, 300) || `HTTP ${upstreamRes.status}` } }
        );
        return;
      }

      const rawList: any[] = Array.isArray(parsed.data?.data)
        ? parsed.data.data
        : Array.isArray(parsed.data?.models)
          ? parsed.data.models
          : Array.isArray(parsed.data)
            ? parsed.data
            : [];

      const models = rawList
        .map((item) => (typeof item === 'string' ? item : String(item?.id || item?.name || '')))
        .filter(Boolean);

      res.json({ models });
    } catch (err: any) {
      res.status(502).json({
        error: { message: err?.message || 'Gagal memuat daftar model dari provider.' },
      });
    }
  });

  // Never let unknown /api/* routes or body-parser errors fall through to HTML responses
  app.use('/api', (_req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.status(404).json({ error: { message: 'Endpoint API tidak ditemukan.' } });
  });

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      res.setHeader('X-Proxy-Relay', '1');
      const status = typeof err?.status === 'number' ? err.status : 400;
      res.status(status).json({
        error: { message: err?.message || 'Terjadi kesalahan pada server API.' },
      });
      return;
    }
    next(err);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (mode: ${isProd ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
