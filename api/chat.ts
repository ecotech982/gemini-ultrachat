import { GoogleGenAI } from '@google/genai';

export interface ChatRequestBody {
  provider?: string;
  providerId?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  messages?: Array<{ role: string; content: string | Array<{ type?: string; text?: string }> }>;
  stream?: boolean;
  mode?: string;
  plugins?: unknown[];
  max_tokens?: number;
  temperature?: number;
}

const DEFAULT_BASE_URLS: Record<string, string> = {
  google_gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  sumopod: 'https://ai.sumopod.com/v1',
  nararouter: 'https://router.bynara.id/v1',
  maiarouter: 'https://api.maiarouter.ai/v1',
  custom_proxy: '',
};

const DEFAULT_MODELS: Record<string, string> = {
  google_gemini: 'gemini-helium',
  openrouter: 'google/gemini-2.5-flash',
  sumopod: 'gpt-4o-mini',
  nararouter: 'auto/bynara',
  maiarouter: 'maia/gemini-2.5-flash',
  custom_proxy: 'gpt-4o-mini',
};

const setCorsHeaders = (res: any) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Proxy-Relay', '1');
};

const sendJson = (res: any, statusCode: number, body: Record<string, any>) => {
  setCorsHeaders(res);
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(body);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
};

const getServerGeminiKey = (): string => {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!raw || raw === 'PLACEHOLDER_API_KEY') return '';
  return raw;
};

const normalizeBaseUrl = (rawUrl: string): string => {
  let trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  // Auto-normalize OpenRouter /api paste without /v1
  if (/^https?:\/\/(eu\.)?openrouter\.ai\/api$/i.test(trimmed)) {
    trimmed = `${trimmed}/v1`;
  }
  // Collapse accidental duplicate slashes inside URL path (preserving protocol://)
  trimmed = trimmed.replace(/^(https?:\/\/[^/]+)(\/.*)$/, (_m, origin, p) => {
    return `${origin}${p.replace(/\/{2,}/g, '/')}`;
  });
  return trimmed.replace(/\/+$/, '');
};

const isPrivateOrLoopbackHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
};

const validateTargetUrl = (rawUrl: string): { valid: boolean; normalized?: string; error?: string } => {
  const normalized = normalizeBaseUrl(rawUrl);
  if (!normalized) {
    return { valid: false, error: 'Base URL tidak boleh kosong.' };
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Base URL harus menggunakan protokol http:// atau https://.' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return {
        valid: false,
        error: 'Host Base URL lokal/privat tidak diizinkan oleh server proxy.',
      };
    }
    return { valid: true, normalized };
  } catch {
    return { valid: false, error: 'Format Base URL tidak valid.' };
  }
};

const buildChatCompletionsEndpoint = (baseUrl: string): string => {
  const clean = normalizeBaseUrl(baseUrl);
  const lower = clean.toLowerCase();
  if (lower.endsWith('/chat/completions')) {
    return clean;
  }
  if (lower.endsWith('/models')) {
    return clean.replace(/\/models$/i, '/chat/completions');
  }
  return `${clean}/chat/completions`;
};

const normalizeGeminiOpenAiEndpoint = (baseUrl: string): string => {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) {
    return 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  }
  const lower = clean.toLowerCase();
  if (lower.endsWith('/chat/completions')) {
    return clean;
  }
  if (lower.includes('generativelanguage.googleapis.com')) {
    const root = clean.replace(/\/(v1beta|v1)(\/openai)?(\/models)?$/i, '');
    return `${root}/v1beta/openai/chat/completions`;
  }
  return buildChatCompletionsEndpoint(clean);
};

const normalizeRelayStatus = (status: number): number => {
  if (status >= 200 && status <= 499) return status;
  if (status === 500 || status === 502 || status === 503 || status === 504) return status;
  if (status >= 520 && status <= 530) return 503;
  return 502;
};

const buildUpstreamHeaders = (provider: string, apiKey: string): Record<string, string> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': provider === 'google_gemini' ? 'aistudio-build' : 'curl/8.7.1',
  };

  if (apiKey && apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`;
  }

  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://gemini-ultra-studio.local';
    headers['X-Title'] = 'Gemini Ultra Chat';
  }

  return headers;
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

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err: any = new Error(message);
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

const readBody = async (req: any): Promise<ChatRequestBody> => {
  if (req.body && typeof req.body === 'object') {
    return req.body as ChatRequestBody;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as ChatRequestBody;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as ChatRequestBody;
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
    // Keep original URI if redirect resolution fails
  } finally {
    clearTimeout(timer);
  }
  return uri;
};

const extractMessageText = (content: string | Array<{ type?: string; text?: string }>): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('');
  }
  return '';
};

const parseUpstreamBody = async (upstreamRes: globalThis.Response) => {
  const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
  const rawText = await upstreamRes.text();
  if (!rawText) return { isJson: false, data: null as any, rawText: '' };

  const trimmed = rawText.trim();
  if (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return { isJson: true, data: JSON.parse(trimmed), rawText };
    } catch {
      // fall through
    }
  }

  if (trimmed.includes('data:')) {
    let assembled = '';
    let lastModel = '';
    for (const line of trimmed.split('\n')) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const jsonStr = l.slice(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      try {
        const chunk = JSON.parse(jsonStr);
        if (chunk.model) lastModel = chunk.model;
        const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
        if (typeof delta === 'string') assembled += delta;
      } catch {
        // ignore partial chunk
      }
    }
    if (assembled) {
      return {
        isJson: true,
        data: {
          model: lastModel,
          choices: [{ index: 0, message: { role: 'assistant', content: assembled } }],
        },
        rawText,
      };
    }
  }

  return { isJson: false, data: null as any, rawText };
};

const formatUpstreamError = (
  provider: string,
  baseUrl: string,
  status: number,
  parsed: { isJson: boolean; data: any; rawText: string }
): { httpStatus: number; body: Record<string, any> } => {
  let host = baseUrl;
  try {
    host = new URL(normalizeBaseUrl(baseUrl)).hostname;
  } catch {
    // keep raw
  }

  const rawText = parsed.rawText || '';
  const rootData = Array.isArray(parsed.data) ? parsed.data[0] : parsed.data;
  const cfCode = Number(rootData?.error_code || 0) || (status >= 520 && status <= 530 ? status : 0);
  const isCfError =
    Boolean(rootData?.cloudflare_error) ||
    cfCode >= 520 ||
    /error code:\s*52\d|origin is unreachable|web server is down/i.test(rawText);

  if (isCfError) {
    const codeLabel = cfCode || status;
    return {
      httpStatus: 503,
      body: {
        error: {
          message: `Server upstream ${host} tidak dapat dijangkau (Cloudflare Error ${codeLabel}). Ini merupakan gangguan di sisi server provider, bukan kesalahan konfigurasi Anda.`,
          status: 503,
          upstreamStatus: codeLabel,
          provider,
          cloudflareError: true,
        },
      },
    };
  }

  if (parsed.isJson && rootData) {
    const nestedErr = rootData?.error;
    const message =
      (typeof nestedErr === 'object' ? nestedErr?.message : typeof nestedErr === 'string' ? nestedErr : '') ||
      rootData?.message ||
      rootData?.detail ||
      `Permintaan ke ${host} gagal (HTTP ${status}).`;

    return {
      httpStatus: normalizeRelayStatus(status),
      body: {
        error: {
          message,
          type: typeof nestedErr === 'object' ? nestedErr?.type : undefined,
          code: typeof nestedErr === 'object' ? nestedErr?.code : undefined,
          status: normalizeRelayStatus(status),
          upstreamStatus: status,
          provider,
        },
      },
    };
  }

  const trimmed = rawText.trim();
  const isHtml = trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html');
  return {
    httpStatus: normalizeRelayStatus(status),
    body: {
      error: {
        message: isHtml
          ? `Server ${host} mengembalikan halaman HTML error (HTTP ${status}), bukan respons JSON API. Periksa Base URL atau status layanan provider.`
          : trimmed.slice(0, 500) || `Upstream server ${host} mengembalikan status HTTP ${status}.`,
        status: normalizeRelayStatus(status),
        upstreamStatus: status,
        provider,
      },
    },
  };
};

const pipeStreamResponse = async (upstreamRes: globalThis.Response, res: any) => {
  setCorsHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  if (!upstreamRes.body) {
    res.end();
    return;
  }

  const reader = upstreamRes.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        res.write(Buffer.from(value));
      }
    }
  } finally {
    res.end();
  }
};

const handleGeminiSearchWithInteractions = async (params: {
  apiKey: string;
  baseUrl: string;
  model: string;
  messages: Array<{ role: string; content: string | Array<{ type?: string; text?: string }> }>;
  res: any;
}) => {
  const { apiKey, baseUrl, model, messages, res } = params;
  const cleanModel = (model || 'gemini-helium').trim().replace(/^models\//, '');
  const cleanBase = normalizeBaseUrl(baseUrl).replace(/\/(v1beta|v1)(\/openai)?(\/models)?$/i, '');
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

  const ai = new GoogleGenAI({ apiKey, httpOptions });

  const systemParts: string[] = [];
  const inputSteps: any[] = [];
  for (const m of messages) {
    const text = extractMessageText(m.content).trim();
    if (!text) continue;
    if (m.role === 'system') {
      systemParts.push(text);
    } else if (m.role === 'assistant') {
      inputSteps.push({ type: 'model_output', content: [{ type: 'text', text }] });
    } else {
      inputSteps.push({ type: 'user_input', content: [{ type: 'text', text }] });
    }
  }

  const systemInstruction = systemParts.join('\n\n') || undefined;
  const input =
    inputSteps.length === 1 && inputSteps[0].type === 'user_input'
      ? inputSteps[0].content[0].text
      : inputSteps;

  const extractCitationsFromSteps = async (steps: any[] | undefined, rawText: string) => {
    const results: Array<{ uri: string; title: string }> = [];
    const seen = new Set<string>();
    const push = (rawUri?: string, rawTitle?: string) => {
      if (!rawUri) return;
      const valid = cleanExtractedUrl(String(rawUri));
      if (!valid || seen.has(valid)) return;
      seen.add(valid);
      let host = 'Referensi Terkait';
      try {
        host = new URL(valid).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
      results.push({ uri: valid, title: (rawTitle || '').trim() || host });
    };

    for (const step of steps ?? []) {
      if (step?.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block?.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann?.type === 'url_citation' && ann.url) {
                push(ann.url, ann.title);
              }
            }
          }
        }
      }
    }

    if (rawText) {
      const mdRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
      let match: RegExpExecArray | null;
      while ((match = mdRegex.exec(rawText)) !== null) push(match[2], match[1]);
      const bareRegex = /(https?:\/\/[^\s<>()[\]"']+)/g;
      while ((match = bareRegex.exec(rawText)) !== null) push(match[1]);
    }

    if (results.length === 0) return undefined;

    const resolved = await Promise.all(
      results.map(async (item) => {
        const resolvedUri = await resolveGroundingRedirect(item.uri);
        let title = item.title;
        if (title.includes('vertexaisearch.cloud.google.com') || title === 'Referensi Terkait') {
          try {
            title = new URL(resolvedUri).hostname.replace(/^www\./, '');
          } catch {
            // keep
          }
        }
        return { uri: resolvedUri, title };
      })
    );

    const deduped: Array<{ uri: string; title: string }> = [];
    const finalSeen = new Set<string>();
    for (const item of resolved) {
      if (finalSeen.has(item.uri)) continue;
      finalSeen.add(item.uri);
      deduped.push(item);
    }
    return deduped.length > 0 ? deduped : undefined;
  };

  const runOnce = async (useSearchTool: boolean) => {
    const reqPayload: Record<string, any> = {
      model: cleanModel,
      input,
      store: false,
    };
    if (systemInstruction) reqPayload.system_instruction = systemInstruction;
    if (useSearchTool) reqPayload.tools = [{ type: 'google_search' }];

    const interaction = await withTimeout(
      ai.interactions.create(reqPayload as any),
      90000,
      'Permintaan ke Google Gemini melebihi batas waktu (90 detik).'
    );

    const rawText =
      (interaction as any)?.output_text || 'Maaf, model tidak mengembalikan teks jawaban.';
    const groundingUrls = await extractCitationsFromSteps((interaction as any)?.steps, rawText);
    return { rawText, groundingUrls };
  };

  try {
    let result;
    try {
      result = await runOnce(true);
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || '');
      const status = typeof firstErr?.status === 'number' ? firstErr.status : 500;
      if (status === 400 || /tool|search|grounding/i.test(msg)) {
        result = await runOnce(false);
      } else {
        throw firstErr;
      }
    }

    sendJson(res, 200, {
      id: `gemini-${Date.now()}`,
      object: 'chat.completion',
      model: cleanModel,
      provider: 'google_gemini',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: result.rawText },
          finish_reason: 'stop',
        },
      ],
      groundingUrls: result.groundingUrls,
    });
  } catch (err: any) {
    const rawStatus = typeof err?.status === 'number' ? err.status : 500;
    let message = String(err?.message || 'Gagal menghubungi layanan Google Gemini.');
    if (message.trim().startsWith('{') || message.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(message);
        const root = Array.isArray(parsed) ? parsed[0] : parsed;
        if (root?.error?.message) message = String(root.error.message);
      } catch {
        // keep
      }
    }
    if (message.includes('httpMeta') || rawStatus === 401) {
      if (rawStatus === 401 || rawStatus === 400) {
        message = 'API Key Google Gemini tidak valid atau belum aktif. Periksa kembali di Settings API.';
      } else if (rawStatus === 403) {
        message = 'Akses Google Gemini ditolak (403). Pastikan API Key memiliki izin aktif.';
      } else if (rawStatus === 404) {
        message = `Model "${cleanModel}" tidak ditemukan (404) pada Google Gemini. Gunakan "Muat Daftar Model" di Settings API.`;
      } else if (rawStatus === 429) {
        message = 'Batas kuota Google Gemini tercapai (429). Coba lagi beberapa saat atau ganti model/API key.';
      }
    }
    const status = normalizeRelayStatus(rawStatus);
    sendJson(res, status, {
      error: {
        message,
        status,
        upstreamStatus: rawStatus,
        provider: 'google_gemini',
      },
    });
  }
};

export async function handleChatRequest(req: any, res: any): Promise<void> {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    if (typeof res.status === 'function' && typeof res.end === 'function') {
      res.status(200).end();
      return;
    }
    res.statusCode = 200;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, {
      error: {
        message: 'Metode tidak diizinkan. Gunakan POST untuk endpoint /api/chat.',
        status: 405,
      },
    });
    return;
  }

  let body: ChatRequestBody;
  try {
    body = await readBody(req);
  } catch {
    sendJson(res, 400, {
      error: {
        message: 'Format body JSON tidak valid.',
        status: 400,
      },
    });
    return;
  }

  const provider = String(body.provider || body.providerId || 'custom_proxy').trim().toLowerCase();
  const rawBaseUrl = String(body.baseUrl || DEFAULT_BASE_URLS[provider] || '').trim();
  const model = String(body.model || DEFAULT_MODELS[provider] || '').trim();
  const stream = Boolean(body.stream);
  const mode = String(body.mode || 'normal').trim();
  const messages = Array.isArray(body.messages) ? body.messages : [];

  if (!model) {
    sendJson(res, 400, {
      error: {
        message: 'Parameter "model" wajib diisi.',
        status: 400,
        provider,
      },
    });
    return;
  }

  if (messages.length === 0) {
    sendJson(res, 400, {
      error: {
        message: 'Parameter "messages" wajib berisi minimal 1 pesan.',
        status: 400,
        provider,
      },
    });
    return;
  }

  const urlCheck = validateTargetUrl(rawBaseUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    sendJson(res, 400, {
      error: {
        message: urlCheck.error || 'Base URL tidak valid.',
        status: 400,
        provider,
      },
    });
    return;
  }

  const normalizedBase = urlCheck.normalized;
  const effectiveApiKey =
    String(body.apiKey || '').trim() || (provider === 'google_gemini' ? getServerGeminiKey() : '');

  if (provider !== 'custom_proxy' && !effectiveApiKey) {
    sendJson(res, 401, {
      error: {
        message:
          provider === 'google_gemini'
            ? 'API Key untuk Google Gemini belum diatur. Masukkan API Key di Settings API atau konfigurasikan GEMINI_API_KEY di server.'
            : `API Key untuk ${provider} wajib diisi.`,
        status: 401,
        provider,
      },
    });
    return;
  }

  const isOfficialGoogleHost = normalizedBase.toLowerCase().includes('generativelanguage.googleapis.com');
  if (
    provider === 'google_gemini' &&
    isOfficialGoogleHost &&
    mode === 'search' &&
    !stream
  ) {
    await handleGeminiSearchWithInteractions({
      apiKey: effectiveApiKey,
      baseUrl: normalizedBase,
      model,
      messages,
      res,
    });
    return;
  }

  const isGeminiProvider = provider === 'google_gemini';
  const targetUrl = isGeminiProvider
    ? normalizeGeminiOpenAiEndpoint(normalizedBase)
    : buildChatCompletionsEndpoint(normalizedBase);

  const cleanModel = isGeminiProvider ? model.replace(/^models\//, '') : model;

  const payload: Record<string, unknown> = {
    model: cleanModel,
    messages,
    stream,
  };
  if (Array.isArray(body.plugins) && body.plugins.length > 0 && !isGeminiProvider) {
    payload.plugins = body.plugins;
  }
  if (typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)) {
    payload.max_tokens = body.max_tokens;
  }
  if (typeof body.temperature === 'number' && Number.isFinite(body.temperature)) {
    payload.temperature = body.temperature;
  }

  const headers = buildUpstreamHeaders(provider, effectiveApiKey);

  try {
    let activeUrl = targetUrl;
    let activePayload = { ...payload };

    let upstreamRes = await fetchWithTimeout(activeUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(activePayload),
    });

    // Auto-retry with /v1/chat/completions if user omitted /v1 in Base URL
    if (
      upstreamRes.status === 404 &&
      !isGeminiProvider &&
      !normalizedBase.toLowerCase().includes('/v1') &&
      !normalizedBase.toLowerCase().endsWith('/chat/completions')
    ) {
      const retryUrl = `${normalizedBase}/v1/chat/completions`;
      const retryRes = await fetchWithTimeout(retryUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(activePayload),
      });
      if (retryRes.status !== 404) {
        activeUrl = retryUrl;
        upstreamRes = retryRes;
      }
    }

    // Retry cleanly if model rejects plugins (400/422)
    if ((upstreamRes.status === 400 || upstreamRes.status === 422) && activePayload.plugins !== undefined) {
      const cloned = { ...activePayload };
      delete cloned.plugins;
      const retryRes = await fetchWithTimeout(activeUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(cloned),
      });
      if (retryRes.ok || retryRes.status !== 404) {
        activePayload = cloned;
        upstreamRes = retryRes;
      }
    }

    // Retry cleanly if reasoning model rejects max_tokens (400)
    if (upstreamRes.status === 400 && activePayload.max_tokens !== undefined) {
      const cloned = { ...activePayload };
      delete cloned.max_tokens;
      const retryRes = await fetchWithTimeout(activeUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(cloned),
      });
      if (retryRes.ok || retryRes.status !== 404) {
        activePayload = cloned;
        upstreamRes = retryRes;
      }
    }

    // Retry bounded max_tokens when OpenRouter returns 402
    if (upstreamRes.status === 402 && activePayload.max_tokens === undefined) {
      const retryRes = await fetchWithTimeout(activeUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...activePayload, max_tokens: 1024 }),
      });
      upstreamRes = retryRes;
    }

    if (!upstreamRes.ok) {
      const parsedErr = await parseUpstreamBody(upstreamRes);
      const formatted = formatUpstreamError(provider, activeUrl, upstreamRes.status, parsedErr);
      sendJson(res, formatted.httpStatus, formatted.body);
      return;
    }

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    if (stream && contentType.includes('text/event-stream')) {
      await pipeStreamResponse(upstreamRes, res);
      return;
    }

    const parsed = await parseUpstreamBody(upstreamRes);
    if (parsed.isJson && parsed.data) {
      sendJson(res, 200, parsed.data);
      return;
    }

    const formatted = formatUpstreamError(provider, activeUrl, upstreamRes.status, parsed);
    sendJson(res, formatted.httpStatus === 200 ? 502 : formatted.httpStatus, formatted.body);
  } catch (err: any) {
    const isAbort = err?.name === 'AbortError';
    const status = isAbort ? 504 : 502;
    sendJson(res, status, {
      error: {
        message: isAbort
          ? 'Permintaan ke provider AI melebihi batas waktu (timeout 90 detik).'
          : err?.message || 'Gagal menghubungi server provider AI.',
        status,
        provider,
      },
    });
  }
}

export default handleChatRequest;
