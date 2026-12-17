/**
 * Service for managing multi-provider AI Settings (Base URL, Model, API Key)
 * locally in the browser's localStorage.
 */

import { GoogleGenAI } from "@google/genai";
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

const dispatchSettingsEvent = () => {
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
};

/**
 * Retrieve the built-in environment API key for Google Gemini if configured.
 */
export const getEnvApiKey = (): string | null => {
  const envKey = process.env.API_KEY || process.env.GEMINI_API_KEY;
  if (!envKey || envKey === 'PLACEHOLDER_API_KEY' || envKey.trim().length === 0) {
    return null;
  }
  return envKey.trim();
};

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

      // Migrate legacy key if google_gemini has no key yet
      if (!mergedProviders.google_gemini.apiKey) {
        const legacy = localStorage.getItem(LEGACY_GEMINI_KEY)?.trim();
        if (legacy) mergedProviders.google_gemini.apiKey = legacy;
      }

      return { activeProvider, providers: mergedProviders };
    }

    // Fresh state: check legacy Gemini key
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

  if (providerId === 'google_gemini') {
    const envKey = getEnvApiKey();
    if (envKey) {
      return { providerId, config, effectiveApiKey: envKey, source: 'env' };
    }
  }

  return { providerId, config, effectiveApiKey: null, source: 'none' };
};

// Backward-compatible helpers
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
  const { providerId, config, effectiveApiKey } = getActiveProviderConfig();
  if (providerId === 'custom_proxy') {
    return Boolean(normalizeBaseUrl(config.baseUrl) && config.model.trim());
  }
  return effectiveApiKey !== null;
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
  if (status === 403 || /permission_denied|forbidden|cloudflare/i.test(rawMsg)) {
    return `Akses ditolak (403): Pastikan API Key memiliki izin atau periksa Base URL. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 404) {
    return `Endpoint atau model tidak ditemukan (404): Periksa kembali Base URL dan nama Model AI Chat. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 429 || /rate.?limit|quota|resource_exhausted/i.test(rawMsg)) {
    return `Batas kuota / rate limit tercapai (429). Coba lagi beberapa saat atau ganti model/API key. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status && status >= 500) {
    return `Server provider sedang mengalami gangguan atau tidak dapat dijangkau (HTTP ${status}). ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (rawMsg) return rawMsg;
  if (status) return `Permintaan gagal dengan status HTTP ${status}.`;
  return 'Gagal terhubung ke server provider AI.';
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
  const apiKey = (config.apiKey || '').trim() || (providerId === 'google_gemini' ? getEnvApiKey() || '' : '');

  if (!baseUrl) {
    return { success: false, models: [], message: 'Base URL wajib diisi terlebih dahulu.' };
  }
  if (providerId !== 'custom_proxy' && !apiKey) {
    return { success: false, models: [], message: 'API Key wajib diisi untuk memuat daftar model.' };
  }

  const useGeminiNative =
    providerId === 'google_gemini' && !isOpenAiCompatibleGeminiUrl(baseUrl);

  try {
    // Localhost URLs must be called directly from the browser
    if (isLocalhostUrl(baseUrl)) {
      const targetUrl = useGeminiNative
        ? `${baseUrl.replace(/\/(v1beta|v1)$/i, '')}/v1beta/models?key=${encodeURIComponent(apiKey)}`
        : buildModelsUrl(baseUrl);

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (!useGeminiNative && apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
      const res = await fetch(targetUrl, { method: 'GET', headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, models: [], message: extractProviderErrorMessage(data, res.status) };
      }
      const rawList: any[] = useGeminiNative
        ? data?.models || []
        : data?.data || data?.models || (Array.isArray(data) ? data : []);
      const models = rawList
        .map((m) => String(typeof m === 'string' ? m : m?.id || m?.name || '').replace(/^models\//, ''))
        .filter(Boolean);
      return { success: true, models };
    }

    // Use backend relay to avoid CORS / WAF issues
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

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, models: [], message: extractProviderErrorMessage(data, res.status) };
    }

    const models: string[] = Array.isArray(data?.models) ? data.models : [];
    return {
      success: true,
      models,
      message: models.length > 0 ? `${models.length} model ditemukan.` : 'Daftar model kosong dari provider.',
    };
  } catch (err: any) {
    return {
      success: false,
      models: [],
      message: err?.message || 'Gagal memuat daftar model dari server provider.',
    };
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
  const apiKey =
    (config.apiKey || '').trim() || (providerId === 'google_gemini' ? getEnvApiKey() || '' : '');

  if (!baseUrl) {
    return { success: false, message: 'Base URL tidak boleh kosong.' };
  }
  if (!model) {
    return { success: false, message: 'Nama Model AI Chat tidak boleh kosong.' };
  }
  if (providerId !== 'custom_proxy' && !apiKey) {
    return { success: false, message: 'API Key tidak boleh kosong.' };
  }
  if (apiKey === 'PLACEHOLDER_API_KEY') {
    return { success: false, message: 'API Key masih berupa placeholder. Masukkan kunci asli Anda.' };
  }

  const useGeminiNative =
    providerId === 'google_gemini' && !isOpenAiCompatibleGeminiUrl(baseUrl);

  try {
    if (useGeminiNative) {
      const isOfficialGoogle =
        baseUrl === 'https://generativelanguage.googleapis.com' ||
        baseUrl.startsWith('https://generativelanguage.googleapis.com/');

      if (isOfficialGoogle) {
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
          model,
          contents: 'Ping test. Balas hanya dengan kata: OK',
        });
        return {
          success: true,
          message: `Koneksi ke ${meta.name} berhasil dan model aktif!`,
          model: response.text ? model : model,
        };
      }

      // Custom Gemini base URL -> relay via /api/proxy/chat
      const res = await fetch('/api/proxy/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId,
          baseUrl,
          apiKey,
          style: 'gemini',
          payload: {
            model,
            contents: [{ role: 'user', parts: [{ text: 'Ping test. Balas hanya dengan kata: OK' }] }],
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, message: extractProviderErrorMessage(data, res.status) };
      }
      return {
        success: true,
        message: `Koneksi ke ${meta.name} berhasil dan model aktif!`,
        model,
      };
    }

    // OpenAI-compatible providers (OpenRouter, Sumopod, NaraRouter, Maia Router, Custom Proxy, or Gemini /openai)
    const payload = {
      model,
      messages: [{ role: 'user', content: 'Ping test. Reply only with OK' }],
      stream: false,
    };

    let res: globalThis.Response;
    if (isLocalhostUrl(baseUrl)) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      res = await fetch(buildChatCompletionsUrl(baseUrl), {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
    } else {
      res = await fetch('/api/proxy/chat', {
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
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, message: extractProviderErrorMessage(data, res.status) };
    }

    const replyText =
      data?.choices?.[0]?.message?.content ||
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

/**
 * Backward-compatible alias for testing Google Gemini key.
 */
export const testApiKey = async (
  key: string
): Promise<{ success: boolean; message: string; model?: string }> => {
  const { providerId, config } = getActiveProviderConfig();
  return testProviderConnection(providerId, { ...config, apiKey: key });
};
