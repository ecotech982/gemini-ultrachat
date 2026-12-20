import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleChatRequest } from './api/chat.ts';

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

const normalizeBaseUrl = (rawUrl: string): string => {
  let trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  if (/^https?:\/\/(eu\.)?openrouter\.ai\/api$/i.test(trimmed)) {
    trimmed = `${trimmed}/v1`;
  }
  trimmed = trimmed.replace(/^(https?:\/\/[^/]+)(\/.*)$/, (_m, origin, p) => {
    return `${origin}${p.replace(/\/{2,}/g, '/')}`;
  });
  return trimmed.replace(/\/+$/, '');
};

const normalizeRelayStatus = (status: number): number => {
  if (status >= 200 && status <= 499) return status;
  if (status === 500 || status === 502 || status === 503 || status === 504) return status;
  if (status >= 520 && status <= 530) return 503;
  return 502;
};

const isBlockedHost = (hostname: string): boolean => {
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
  try {
    const normalized = normalizeBaseUrl(rawUrl);
    if (!normalized) return { valid: false, error: 'Base URL tidak boleh kosong.' };
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Base URL harus menggunakan protokol http:// atau https://.' };
    }
    if (isBlockedHost(parsed.hostname)) {
      return { valid: false, error: 'Host Base URL lokal/privat tidak diizinkan.' };
    }
    return { valid: true, normalized };
  } catch {
    return { valid: false, error: 'Format Base URL tidak valid.' };
  }
};

const buildModelsHeaders = (providerId: string, apiKey: string): Record<string, string> => {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': providerId === 'google_gemini' ? 'aistudio-build' : 'curl/8.7.1',
  };
  if (apiKey && apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`;
  }
  if (providerId === 'openrouter') {
    headers['HTTP-Referer'] = 'https://gemini-ultra-studio.local';
    headers['X-Title'] = 'Gemini Ultra Chat';
  }
  return headers;
};

const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs = 20000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const parseJsonSafe = async (res: globalThis.Response) => {
  const rawText = await res.text();
  if (!rawText) return { isJson: false, data: null as any, rawText: '' };
  try {
    return { isJson: true, data: JSON.parse(rawText), rawText };
  } catch {
    return { isJson: false, data: null as any, rawText };
  }
};

async function startServer() {
  const app = express();

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(200).end();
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

  app.options('/api/chat', (req: Request, res: Response) => {
    void handleChatRequest(req, res);
  });

  app.post('/api/chat', (req: Request, res: Response) => {
    void handleChatRequest(req, res);
  });

  /**
   * Fetch available model list server-side for all 6 providers (no browser CORS block).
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
      if (!check.valid || !check.normalized) {
        res.status(400).json({ error: { message: check.error || 'Base URL tidak valid.' } });
        return;
      }

      const normalizedBase = check.normalized;
      const effectiveApiKey =
        (apiKey || '').trim() || (providerId === 'google_gemini' ? getServerGeminiKey() : '');

      const sendUpstreamErr = (status: number, data: any, rawText: string) => {
        const root = Array.isArray(data) ? data[0] : data;
        const cfCode = Number(root?.error_code || 0) || (status >= 520 && status <= 530 ? status : 0);
        const isCf =
          Boolean(root?.cloudflare_error) ||
          cfCode >= 520 ||
          /error code:\s*52\d|origin is unreachable|web server is down/i.test(rawText || '');

        let host = normalizedBase;
        try {
          host = new URL(normalizedBase).hostname;
        } catch {
          // keep
        }

        if (isCf) {
          res.status(503).json({
            error: {
              message: `Server upstream ${host} tidak dapat dijangkau (Cloudflare Error ${cfCode || status}). Ini merupakan gangguan di sisi server provider.`,
              status: 503,
              upstreamStatus: cfCode || status,
              cloudflareError: true,
            },
          });
          return;
        }

        const safeStatus = normalizeRelayStatus(status);
        const msg =
          root?.error?.message ||
          (typeof root?.error === 'string' ? root.error : '') ||
          root?.message ||
          rawText.slice(0, 300) ||
          `Gagal memuat daftar model (HTTP ${status}).`;
        res.status(safeStatus).json({ error: { message: msg, status: safeStatus, upstreamStatus: status } });
      };

      if (style === 'gemini') {
        const cleanGeminiBase = normalizedBase.replace(/\/(v1beta|v1)(\/openai)?(\/models)?$/i, '');
        const targetUrl = `${cleanGeminiBase}/v1beta/models?key=${encodeURIComponent(effectiveApiKey)}`;
        const upstreamRes = await fetchWithTimeout(targetUrl, {
          method: 'GET',
          headers: { Accept: 'application/json', 'User-Agent': 'aistudio-build' },
        });
        const parsed = await parseJsonSafe(upstreamRes);
        if (!upstreamRes.ok) {
          sendUpstreamErr(upstreamRes.status, parsed.data, parsed.rawText);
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

      const headers = buildModelsHeaders(providerId || 'custom_proxy', effectiveApiKey);
      let upstreamRes = await fetchWithTimeout(buildModelsEndpoint(normalizedBase), {
        method: 'GET',
        headers,
      });

      if (
        upstreamRes.status === 404 &&
        !normalizedBase.toLowerCase().includes('/v1') &&
        !normalizedBase.toLowerCase().endsWith('/models')
      ) {
        upstreamRes = await fetchWithTimeout(`${normalizedBase}/v1/models`, {
          method: 'GET',
          headers,
        });
      }

      const parsed = await parseJsonSafe(upstreamRes);
      if (!upstreamRes.ok) {
        sendUpstreamErr(upstreamRes.status, parsed.data, parsed.rawText);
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
    console.log(
      `Server running on http://0.0.0.0:${PORT} (mode: ${isProd ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
