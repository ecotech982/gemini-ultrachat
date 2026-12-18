/**
 * Service for managing multi-provider AI Settings (Base URL, Model, API Key)
 * locally in the browser's localStorage, plus deployment-safe relay & direct fallback.
 */

import { ApiSettings, ProviderConfig, ProviderId } from "../types";
import {
  PROVIDERS,
  createDefaultApiSettings,
  createDefaultProviderConfig,
  normalizeBaseUrl,
  isLocalhostUrl,
  isOpenAiCompatibleGeminiUrl,
  buildChatCompletionsUrl,
  buildModelsUrl,
} from "./providers";

const SETTINGS_STORAGE_KEY = 'ai_provider_settings_v1';
const LEGACY_GEMINI_KEY = 'gemini_local_api_key';
const EVENT_NAME = 'ai_provider_settings_changed';

export const GEMINI_FALLBACK_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
];

let serverGeminiKeyAvailable = false;
let serverStatusChecked = false;
let serverStatusPromise: Promise<boolean> | null = null;

const dispatchSettingsEvent = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
};

/**
 * Check with the server whether a built-in GEMINI_API_KEY environment variable is configured.
 * The key itself always stays on the server.
 */
export const refreshServerGeminiStatus = async (): Promise<boolean> => {
  if (serverStatusPromise) return serverStatusPromise;
  serverStatusPromise = (async () => {
    try {
      const res = await fetch('/api/gemini/status', { method: 'GET' });
      if (res.ok && !res.headers.get('content-type')?.includes('text/html')) {
        const data = await res.json().catch(() => ({}));
        const nextVal = Boolean(data?.hasServerKey);
        const changed = nextVal !== serverGeminiKeyAvailable || !serverStatusChecked;
        serverGeminiKeyAvailable = nextVal;
        serverStatusChecked = true;
        if (changed) dispatchSettingsEvent();
        return serverGeminiKeyAvailable;
      }
    } catch {
      // ignore network error during startup check
    } finally {
      serverStatusPromise = null;
    }
    serverStatusChecked = true;
    return serverGeminiKeyAvailable;
  })();
  return serverStatusPromise;
};

export const hasServerGeminiKey = (): boolean => {
  return serverGeminiKeyAvailable;
};

if (typeof window !== 'undefined') {
  void refreshServerGeminiStatus();
}

/**
 * Read complete multi-provider settings from localStorage with legacy migration.
 */
export const getApiSettings = (): ApiSettings => {
  const defaults = createDefaultApiSettings();

  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ApiSettings>;
      const activeProvider: ProviderId =
        parsed.activeProvider && PROVIDERS[parsed.activeProvider]
          ? parsed.activeProvider
          : 'google_gemini';

      const mergedProviders = { ...defaults.providers };
      (Object.keys(PROVIDERS) as ProviderId[]).forEach((pid) => {
        const savedCfg = parsed.providers?.[pid];
        if (savedCfg) {
          mergedProviders[pid] = {
            baseUrl:
              typeof savedCfg.baseUrl === 'string'
                ? savedCfg.baseUrl
                : defaults.providers[pid].baseUrl,
            model:
              typeof savedCfg.model === 'string' && savedCfg.model.trim().length > 0
                ? savedCfg.model
                : defaults.providers[pid].model,
            apiKey: typeof savedCfg.apiKey === 'string' ? savedCfg.apiKey : '',
          };
        }
      });

      if (!mergedProviders.google_gemini.apiKey) {
        const legacy = localStorage.getItem(LEGACY_GEMINI_KEY)?.trim();
        if (legacy) mergedProviders.google_gemini.apiKey = legacy;
      }

      return { activeProvider, providers: mergedProviders };
    }

    const legacy = localStorage.getItem(LEGACY_GEMINI_KEY)?.trim();
    if (legacy) {
      defaults.providers.google_gemini.apiKey = legacy;
    }
    return defaults;
  } catch (e) {
    console.error('Failed to read AI provider settings:', e);
    return defaults;
  }
};

/**
 * Save complete multi-provider settings to localStorage.
 */
export const saveApiSettings = (settings: ApiSettings): void => {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    const geminiKey = settings.providers.google_gemini?.apiKey?.trim();
    if (geminiKey) {
      localStorage.setItem(LEGACY_GEMINI_KEY, geminiKey);
    } else {
      localStorage.removeItem(LEGACY_GEMINI_KEY);
    }
    dispatchSettingsEvent();
  } catch (e) {
    console.error('Failed to save AI provider settings:', e);
  }
};

/**
 * Update a single provider configuration and optionally activate it.
 */
export const setProviderConfig = (
  providerId: ProviderId,
  config: ProviderConfig,
  setAsActive: boolean = true
): ApiSettings => {
  const current = getApiSettings();
  const next: ApiSettings = {
    activeProvider: setAsActive ? providerId : current.activeProvider,
    providers: {
      ...current.providers,
      [providerId]: {
        baseUrl: config.baseUrl.trim(),
        model: config.model.trim() || PROVIDERS[providerId].defaultModel,
        apiKey: config.apiKey.trim(),
      },
    },
  };
  saveApiSettings(next);
  return next;
};

/**
 * Switch active provider without losing stored configs.
 */
export const setActiveProvider = (providerId: ProviderId): ApiSettings => {
  const current = getApiSettings();
  const next: ApiSettings = {
    ...current,
    activeProvider: providerId,
  };
  saveApiSettings(next);
  return next;
};

/**
 * Reset a single provider config back to its defaults (clearing its local API key).
 */
export const resetProviderConfig = (providerId: ProviderId): ApiSettings => {
  const current = getApiSettings();
  const next: ApiSettings = {
    ...current,
    providers: {
      ...current.providers,
      [providerId]: createDefaultProviderConfig(providerId),
    },
  };
  saveApiSettings(next);
  return next;
};

export const getActiveProviderId = (): ProviderId => {
  return getApiSettings().activeProvider;
};

export const getActiveProviderConfig = (): {
  providerId: ProviderId;
  config: ProviderConfig;
  effectiveApiKey: string | null;
  source: 'local' | 'env' | 'none';
} => {
  const settings = getApiSettings();
  const providerId = settings.activeProvider;
  const config = settings.providers[providerId] || createDefaultProviderConfig(providerId);
  const localKey = config.apiKey?.trim() || null;

  if (localKey) {
    return { providerId, config, effectiveApiKey: localKey, source: 'local' };
  }

  if (providerId === 'google_gemini' && serverGeminiKeyAvailable) {
    return { providerId, config, effectiveApiKey: null, source: 'env' };
  }

  return { providerId, config, effectiveApiKey: null, source: 'none' };
};

export const getLocalApiKey = (): string | null => {
  const { config } = getActiveProviderConfig();
  return config.apiKey?.trim() || null;
};

export const setLocalApiKey = (key: string): void => {
  const { providerId, config } = getActiveProviderConfig();
  setProviderConfig(providerId, { ...config, apiKey: key }, true);
};

export const removeLocalApiKey = (): void => {
  const { providerId, config } = getActiveProviderConfig();
  setProviderConfig(providerId, { ...config, apiKey: '' }, false);
};

export const getEffectiveApiKey = (): string | null => {
  return getActiveProviderConfig().effectiveApiKey;
};

export const getApiKeySource = (): 'local' | 'env' | 'none' => {
  return getActiveProviderConfig().source;
};

export const hasConfiguredApiKey = (): boolean => {
  const { providerId, config, source } = getActiveProviderConfig();
  if (providerId === 'custom_proxy') {
    return Boolean(normalizeBaseUrl(config.baseUrl) && config.model.trim());
  }
  if (providerId === 'google_gemini') {
    return source === 'local' || source === 'env';
  }
  return source === 'local';
};

export const maskApiKey = (key: string): string => {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
};

export const subscribeToApiKeyChanges = (callback: () => void): (() => void) => {
  const handler = () => callback();
  window.addEventListener(EVENT_NAME, handler);
  window.addEventListener('storage', handler);
  if (!serverStatusChecked) {
    void refreshServerGeminiStatus();
  }
  return () => {
    window.removeEventListener(EVENT_NAME, handler);
    window.removeEventListener('storage', handler);
  };
};

/**
 * Helper to extract human-readable error message from provider JSON/text responses.
 */
export const extractProviderErrorMessage = (data: any, status?: number): string => {
  const rawMsg =
    data?.error?.message ||
    (typeof data?.error === 'string' ? data.error : '') ||
    data?.message ||
    data?.detail ||
    data?.title ||
    '';

  if (status === 401 || /invalid.*api.?key|unauthorized|incorrect api key/i.test(rawMsg)) {
    return `Autentikasi gagal (401): API Key tidak valid atau belum aktif. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 402 || /more credits|fewer max_tokens|insufficient.*balance|payment required/i.test(rawMsg)) {
    return `Saldo/kredit akun provider tidak mencukupi (402). ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 403 || /permission_denied|forbidden|cloudflare/i.test(rawMsg)) {
    return `Akses ditolak (403): Pastikan API Key memiliki izin atau periksa Base URL. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 404) {
    return `Endpoint atau model tidak ditemukan (404): Periksa kembali Base URL dan nama Model AI Chat. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 429 || /rate.?limit|quota|resource_exhausted/i.test(rawMsg)) {
    const cleanedMsg = rawMsg
      .replace(/For more information on this error,\s*head to:\s*https?:\/\/[^\s)]+\.?/gi, '')
      .replace(/To monitor your current usage,\s*head to:\s*https?:\/\/[^\s)]+\.?/gi, '')
      .replace(/Please check your plan and billing details\.?/gi, '')
      .replace(/https?:\/\/aistudio\.google\.com\/(?:docs\/rate-limits|rate-limit)[^\s)]*/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (/exceeded your current quota|resource_exhausted|quota/i.test(rawMsg)) {
      return 'Batas kuota / rate limit Google Gemini tercapai (429). Tunggu beberapa saat, ganti model di Settings API (misalnya gemini-helium atau gemini-3.5-flash-lite), periksa kuota akun Google AI Studio Anda, atau beralih ke provider lain.';
    }
    return `Batas kuota / rate limit tercapai (429). Coba lagi beberapa saat atau ganti model/API key.${cleanedMsg ? ` (${cleanedMsg})` : ''}`;
  }
  if (status && status >= 500) {
    return `Server provider sedang mengalami gangguan atau tidak dapat dijangkau (HTTP ${status}). ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
    return 'Gagal terhubung langsung dari browser (kemungkinan terblokir CORS/jaringan). Pastikan Base URL benar atau gunakan server proxy aktif.';
  }
  if (rawMsg) return rawMsg;
  if (status) return `Permintaan gagal dengan status HTTP ${status}.`;
  return 'Gagal terhubung ke server provider AI.';
};

/**
 * Safely parse JSON or SSE response on client side.
 */
export const safeParseResponse = async (res: globalThis.Response) => {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  if (!text) return { isJson: false, isHtml: false, data: null as any, text: '' };

  const trimmed = text.trim();
  const isHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (isHtml) {
    return { isJson: false, isHtml: true, data: null as any, text };
  }

  if (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return { isJson: true, isHtml: false, data: JSON.parse(trimmed), text };
    } catch {
      // fall through
    }
  }

  // SSE fallback if proxy streams despite stream: false
  if (text.includes('data:')) {
    const lines = text.split('\n');
    let assembled = '';
    let lastModel = '';
    for (const line of lines) {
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
        isHtml: false,
        data: { model: lastModel, choices: [{ message: { role: 'assistant', content: assembled } }] },
        text,
      };
    }
  }

  return { isJson: false, isHtml: false, data: null as any, text };
};

/**
 * Determine if `/api/*` response genuinely came from our Express backend
 * (vs static CDN/SPA fallback serving index.html or 404/405).
 */
export const isValidRelayResponse = (
  res: globalThis.Response,
  parsed: { isJson: boolean; isHtml: boolean; data: any }
) => {
  if (res.headers.get('x-proxy-relay') === '1') return true;
  if (parsed.isHtml) return false;
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return Boolean(
      parsed.isJson &&
        (parsed.data?.error || parsed.data?.choices || parsed.data?.models || parsed.data?.success)
    );
  }
  return parsed.isJson;
};

/**
 * Shared OpenAI-compatible chat request executor with:
 * 1) Express relay (`/api/proxy/chat`) for CORS/WAF-free routing in full-stack deployments
 * 2) Automatic direct browser fallback if deployed on static hosting without Express backend
 * 3) Automatic `/v1/chat/completions` retry on 404 when Base URL omits `/v1`
 * 4) Automatic retry on `max_tokens` rejection (400) or credit bounds (402)
 */
export const callOpenAiChatWithFallback = async (params: {
  providerId: ProviderId;
  baseUrl: string;
  apiKey: string;
  payload: Record<string, any>;
}): Promise<{ ok: boolean; status: number; data: any }> => {
  const { providerId, baseUrl, apiKey, payload } = params;
  const normalizedBase = normalizeBaseUrl(baseUrl);

  const callDirect = async () => {
    const endpoint = buildChatCompletionsUrl(normalizedBase);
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

    const doPost = async (url: string, bodyObj: Record<string, any>) => {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
      });
      const parsed = await safeParseResponse(res);
      return { res, parsed };
    };

    let activeUrl = endpoint;
    let { res, parsed } = await doPost(activeUrl, payload);

    // Retry with /v1/chat/completions if user omitted /v1 in Base URL
    if (
      res.status === 404 &&
      !normalizedBase.toLowerCase().includes('/v1') &&
      !normalizedBase.toLowerCase().endsWith('/chat/completions')
    ) {
      activeUrl = `${normalizedBase}/v1/chat/completions`;
      const retry = await doPost(activeUrl, payload);
      if (retry.res.status !== 404) {
        res = retry.res;
        parsed = retry.parsed;
      }
    }

    let activePayload = { ...payload };

    // Retry without plugins if model rejects it
    if ((res.status === 400 || res.status === 422) && activePayload.plugins !== undefined) {
      delete activePayload.plugins;
      const retry = await doPost(activeUrl, activePayload);
      res = retry.res;
      parsed = retry.parsed;
    }

    // Retry without max_tokens if model rejects it (e.g. o1/o3/reasoning)
    if (res.status === 400 && activePayload.max_tokens !== undefined) {
      delete activePayload.max_tokens;
      const retry = await doPost(activeUrl, activePayload);
      res = retry.res;
      parsed = retry.parsed;
    }

    // Retry bounded max_tokens if OpenRouter returns 402
    if (res.status === 402 && activePayload.max_tokens === undefined) {
      const retry = await doPost(activeUrl, { ...activePayload, max_tokens: 1024 });
      res = retry.res;
      parsed = retry.parsed;
    }

    return {
      ok: res.ok,
      status: res.status,
      data: parsed.data || { error: { message: parsed.text?.slice(0, 400) || `HTTP ${res.status}` } },
    };
  };

  if (isLocalhostUrl(normalizedBase) && providerId !== 'google_gemini') {
    return callDirect();
  }

  try {
    const relayRes = await fetch('/api/proxy/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId,
        baseUrl: normalizedBase,
        apiKey,
        style: 'openai',
        payload,
      }),
    });
    const parsed = await safeParseResponse(relayRes);

    if (isValidRelayResponse(relayRes, parsed)) {
      return {
        ok: relayRes.ok,
        status: relayRes.status,
        data: parsed.data || { error: { message: parsed.text?.slice(0, 400) || `HTTP ${relayRes.status}` } },
      };
    }

    if (providerId === 'google_gemini' && !apiKey.trim()) {
      return {
        ok: false,
        status: 502,
        data: {
          error: {
            message:
              'Server relay Gemini tidak tersedia. Masukkan API Key Google Gemini di Settings API atau pastikan server backend aktif.',
          },
        },
      };
    }

    // Static hosting fallback (Express relay not present; uses user-supplied API Key)
    return await callDirect();
  } catch {
    if (providerId === 'google_gemini' && !apiKey.trim()) {
      return {
        ok: false,
        status: 502,
        data: {
          error: {
            message:
              'Gagal menghubungi server relay Gemini. Masukkan API Key Google Gemini di Settings API atau pastikan server backend aktif.',
          },
        },
      };
    }
    return await callDirect();
  }
};

/**
 * Fetch available models from any of the 6 providers.
 */
export const fetchAvailableModels = async (
  providerId: ProviderId,
  config: ProviderConfig
): Promise<{ success: boolean; models: string[]; message?: string }> => {
  const meta = PROVIDERS[providerId];
  const baseUrl = normalizeBaseUrl(config.baseUrl || meta.defaultBaseUrl);
  const apiKey = (config.apiKey || '').trim();

  if (!baseUrl) {
    return { success: false, models: [], message: 'Base URL wajib diisi terlebih dahulu.' };
  }

  if (providerId === 'google_gemini' && !apiKey && !serverGeminiKeyAvailable) {
    await refreshServerGeminiStatus();
  }

  if (
    providerId !== 'custom_proxy' &&
    !apiKey &&
    !(providerId === 'google_gemini' && serverGeminiKeyAvailable)
  ) {
    return { success: false, models: [], message: 'API Key wajib diisi untuk memuat daftar model.' };
  }

  const useGeminiNative =
    providerId === 'google_gemini' && !isOpenAiCompatibleGeminiUrl(baseUrl);

  const callDirectModels = async () => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const targetUrl = buildModelsUrl(baseUrl);
    let res = await fetch(targetUrl, { method: 'GET', headers });

    if (
      res.status === 404 &&
      !baseUrl.toLowerCase().includes('/v1') &&
      !baseUrl.toLowerCase().endsWith('/models')
    ) {
      res = await fetch(`${baseUrl}/v1/models`, { method: 'GET', headers });
    }

    const parsed = await safeParseResponse(res);
    if (!res.ok) {
      return { success: false, models: [] as string[], message: extractProviderErrorMessage(parsed.data, res.status) };
    }

    const rawList: any[] =
      parsed.data?.data || parsed.data?.models || (Array.isArray(parsed.data) ? parsed.data : []);

    const models = rawList
      .map((m) => String(typeof m === 'string' ? m : m?.id || m?.name || '').replace(/^models\//, ''))
      .filter(Boolean);

    return {
      success: true,
      models,
      message: models.length > 0 ? `${models.length} model ditemukan.` : 'Daftar model kosong dari provider.',
    };
  };

  const callDirectGeminiModels = async () => {
    const cleanGeminiBase = baseUrl.replace(/\/(v1beta|v1)(\/models)?$/i, '') || 'https://generativelanguage.googleapis.com';
    const res = await fetch(`${cleanGeminiBase}/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const parsed = await safeParseResponse(res);
    if (!res.ok) {
      return {
        success: false,
        models: [] as string[],
        message: extractProviderErrorMessage(parsed.data, res.status),
      };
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
    return {
      success: true,
      models,
      message: models.length > 0 ? `${models.length} model ditemukan.` : 'Daftar model kosong dari provider.',
    };
  };

  try {
    if (isLocalhostUrl(baseUrl) && providerId !== 'google_gemini') {
      return await callDirectModels();
    }

    const res = await fetch('/api/proxy/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId,
        baseUrl,
        apiKey,
        style: useGeminiNative ? 'gemini' : 'openai',
      }),
    });

    const parsed = await safeParseResponse(res);
    if (!isValidRelayResponse(res, parsed)) {
      if (providerId === 'google_gemini' && !apiKey) {
        return {
          success: false,
          models: [],
          message: 'Server relay Gemini tidak tersedia. Masukkan API Key Google Gemini Anda untuk memuat daftar model.',
        };
      }
      return useGeminiNative ? await callDirectGeminiModels() : await callDirectModels();
    }

    if (!res.ok) {
      return { success: false, models: [], message: extractProviderErrorMessage(parsed.data, res.status) };
    }

    const models: string[] = Array.isArray(parsed.data?.models) ? parsed.data.models : [];
    return {
      success: true,
      models,
      message: models.length > 0 ? `${models.length} model ditemukan.` : 'Daftar model kosong dari provider.',
    };
  } catch (err: any) {
    if (providerId === 'google_gemini' && !apiKey) {
      return {
        success: false,
        models: [],
        message: extractProviderErrorMessage(err?.message ? { message: err.message } : err, err?.status),
      };
    }
    try {
      return useGeminiNative ? await callDirectGeminiModels() : await callDirectModels();
    } catch (directErr: any) {
      return {
        success: false,
        models: [],
        message: extractProviderErrorMessage(
          directErr?.message ? { message: directErr.message } : directErr,
          directErr?.status
        ),
      };
    }
  }
};

/**
 * Test connection & credentials for any of the 6 providers.
 */
export const testProviderConnection = async (
  providerId: ProviderId,
  config: ProviderConfig
): Promise<{ success: boolean; message: string; model?: string }> => {
  const meta = PROVIDERS[providerId];
  const baseUrl = normalizeBaseUrl(config.baseUrl || meta.defaultBaseUrl);
  const model = (config.model || meta.defaultModel).trim();
  const apiKey = (config.apiKey || '').trim();

  if (!baseUrl) {
    return { success: false, message: 'Base URL tidak boleh kosong.' };
  }
  if (!model) {
    return { success: false, message: 'Nama Model AI Chat tidak boleh kosong.' };
  }

  if (providerId === 'google_gemini' && !apiKey && !serverGeminiKeyAvailable) {
    await refreshServerGeminiStatus();
  }

  if (
    providerId !== 'custom_proxy' &&
    !apiKey &&
    !(providerId === 'google_gemini' && serverGeminiKeyAvailable)
  ) {
    return { success: false, message: 'API Key tidak boleh kosong.' };
  }
  if (apiKey === 'PLACEHOLDER_API_KEY') {
    return { success: false, message: 'API Key masih berupa placeholder. Masukkan kunci asli Anda.' };
  }

  const useGeminiNative =
    providerId === 'google_gemini' && !isOpenAiCompatibleGeminiUrl(baseUrl);

  const testGeminiDirectRest = async (
    cleanGeminiBase: string,
    cleanModel: string
  ): Promise<{ success: boolean; message: string; model?: string; switchedFrom?: string }> => {
    const targetBase = cleanGeminiBase || 'https://generativelanguage.googleapis.com';
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Ping test. Balas hanya dengan kata: OK' }] }],
    });

    const candidates = [
      cleanModel,
      ...GEMINI_FALLBACK_MODELS.filter((m) => m !== cleanModel),
    ];

    let lastStatus = 502;
    let lastData: any = null;
    let sawQuotaError = false;

    for (const candidateModel of candidates) {
      let res = await fetch(
        `${targetBase}/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body,
        }
      );

      if (res.status === 404 && !baseUrl.toLowerCase().includes('/v1beta')) {
        const retryV1 = await fetch(
          `${targetBase}/v1/models/${encodeURIComponent(candidateModel)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body,
          }
        );
        if (retryV1.ok || retryV1.status !== 404) {
          res = retryV1;
        }
      }

      const parsed = await safeParseResponse(res);
      if (res.ok) {
        const switched = candidateModel !== cleanModel;
        return {
          success: true,
          switchedFrom: switched ? cleanModel : undefined,
          message: switched
            ? `Model "${cleanModel}" sedang terkena batas kuota/tidak tersedia. Otomatis beralih ke "${candidateModel}" — koneksi berhasil & pengaturan siap digunakan!`
            : `Koneksi ke ${meta.name} berhasil! Pengaturan telah siap digunakan.`,
          model: candidateModel,
        };
      }

      lastStatus = res.status;
      lastData = parsed.data;
      const errText = String(parsed.data?.error?.message || parsed.data?.message || '');

      if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(errText)) {
        return {
          success: false,
          message: extractProviderErrorMessage(parsed.data, res.status),
        };
      }

      if (res.status === 429 || /quota|rate.?limit|resource_exhausted/i.test(errText)) {
        sawQuotaError = true;
        continue;
      }

      if (res.status === 404 || /not found|not_found/i.test(errText)) {
        continue;
      }

      break;
    }

    if (sawQuotaError) {
      return {
        success: false,
        message:
          'Batas kuota / rate limit Google Gemini tercapai (429) pada semua model yang dicoba. Tunggu beberapa saat, periksa kuota akun Google AI Studio Anda, atau beralih ke provider lain (OpenRouter / Sumopod / NaraRouter / Maia Router) di Settings API.',
      };
    }

    return {
      success: false,
      message: extractProviderErrorMessage(lastData, lastStatus),
    };
  };

  try {
    if (useGeminiNative) {
      const cleanGeminiBase = baseUrl.replace(/\/(v1beta|v1)(\/models)?$/i, '');
      const cleanModel = model.replace(/^models\//, '');

      try {
        const res = await fetch('/api/gemini/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseUrl: cleanGeminiBase || 'https://generativelanguage.googleapis.com',
            model: cleanModel,
            apiKey,
          }),
        });
        const parsed = await safeParseResponse(res);

        if (isValidRelayResponse(res, parsed)) {
          if (!res.ok) {
            return { success: false, message: extractProviderErrorMessage(parsed.data, res.status) };
          }
          return {
            success: true,
            message: parsed.data?.message || `Koneksi ke ${meta.name} berhasil! Pengaturan telah siap digunakan.`,
            model: parsed.data?.model || cleanModel,
          };
        }
      } catch {
        // Express backend unreachable; fall through to direct user-key check if available
      }

      if (apiKey) {
        return await testGeminiDirectRest(cleanGeminiBase, cleanModel);
      }

      return {
        success: false,
        message:
          'Server backend Gemini tidak dapat dijangkau. Masukkan API Key Google Gemini Anda di kolom API Key atau pastikan server backend aktif.',
      };
    }

    // OpenAI-compatible providers (OpenRouter, Sumopod, NaraRouter, Maia Router, Custom Proxy, or Gemini /openai)
    const { ok, status, data } = await callOpenAiChatWithFallback({
      providerId,
      baseUrl,
      apiKey,
      payload: {
        model,
        messages: [{ role: 'user', content: 'Ping test. Reply only with OK' }],
        max_tokens: 32,
        stream: false,
      },
    });

    if (!ok) {
      return { success: false, message: extractProviderErrorMessage(data, status) };
    }

    const replyText =
      data?.choices?.[0]?.message?.content ||
      data?.choices?.[0]?.message?.reasoning_content ||
      data?.choices?.[0]?.text ||
      data?.content?.[0]?.text ||
      '';

    if (!replyText && !data?.choices) {
      return {
        success: false,
        message: 'Server merespons 200 OK tetapi format balasan tidak dikenali sebagai OpenAI Chat Completions.',
      };
    }

    return {
      success: true,
      message: `Koneksi ke ${meta.name} berhasil! Model siap digunakan.`,
      model: data?.model || model,
    };
  } catch (err: any) {
    return {
      success: false,
      message: extractProviderErrorMessage(err?.message ? { message: err.message } : err, err?.status),
    };
  }
};

export const testApiKey = async (
  key: string
): Promise<{ success: boolean; message: string; model?: string }> => {
  const { providerId, config } = getActiveProviderConfig();
  return testProviderConnection(providerId, { ...config, apiKey: key });
};
