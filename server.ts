import express, { type Request, type Response } from 'express';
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('X-Proxy-Relay', '1');
    res.json({ ok: true });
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

      if (style === 'gemini') {
        const model = String(payload?.model || 'gemini-2.5-flash').replace(/^models\//, '');
        const cleanGeminiBase = normalizedBase.replace(/\/(v1beta|v1)(\/models)?$/i, '');
        const targetUrl = `${cleanGeminiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        const geminiPayload = { ...(payload || {}) };
        delete geminiPayload.model;

        const upstreamRes = await fetchWithTimeout(targetUrl, {
          method: 'POST',
          headers: buildHeaders(providerId || 'google_gemini', apiKey || '', 'gemini'),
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
      const headers = buildHeaders(providerId || 'custom_proxy', apiKey || '', 'bearer');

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

      if (style === 'gemini') {
        const cleanGeminiBase = normalizedBase.replace(/\/(v1beta|v1)(\/models)?$/i, '');
        const targetUrl = `${cleanGeminiBase}/v1beta/models?key=${encodeURIComponent(apiKey || '')}`;
        const upstreamRes = await fetchWithTimeout(
          targetUrl,
          {
            method: 'GET',
            headers: { Accept: 'application/json', 'User-Agent': 'curl/8.7.1' },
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

      const headers = buildHeaders(providerId || 'custom_proxy', apiKey || '', 'bearer');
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
