/**
 * Multi-provider AI settings storage (Base URL, Model AI Chat, API Key)
 * with server-side proxy execution via `/api/chat` and `/api/proxy/models`.
 */

import { ApiSettings, ProviderConfig, ProviderId } from '../types';
import {
  PROVIDERS,
  createDefaultApiSettings,
  createDefaultProviderConfig,
  normalizeBaseUrl,
  isOpenAiCompatibleGeminiUrl,
} from './providers';

const SETTINGS_STORAGE_KEY = 'ai_provider_settings_v1';
const LEGACY_GEMINI_KEY = 'gemini_local_api_key';
const EVENT_NAME = 'ai_provider_settings_changed';

let serverGeminiKeyAvailable = false;
let serverStatusChecked = false;
let serverStatusPromise: Promise<boolean> | null = null;

const dispatchSettingsEvent = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  }
};

export const refreshServerGeminiStatus = async (): Promise<boolean> => {
  if (serverStatusPromise) return serverStatusPromise;
  serverStatusPromise = (async () => {
    try {
      const res = await fetch('/api/gemini/status', { method: 'GET' });
      if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) {
        const data = await res.json().catch(() => ({}));
        const nextVal = Boolean(data?.hasServerKey);
        const changed = nextVal !== serverGeminiKeyAvailable || !serverStatusChecked;
        serverGeminiKeyAvailable = nextVal;
        serverStatusChecked = true;
        if (changed) dispatchSettingsEvent();
        return serverGeminiKeyAvailable;
      }
    } catch {
      // ignore startup check network failure
    } finally {
      serverStatusPromise = null;
    }
    serverStatusChecked = true;
    return serverGeminiKeyAvailable;
  })();
  return serverStatusPromise;
};

export const hasServerGeminiKey = (): boolean => serverGeminiKeyAvailable;

if (typeof window !== 'undefined') {
  void refreshServerGeminiStatus();
}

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

export const setActiveProvider = (providerId: ProviderId): ApiSettings => {
  const current = getApiSettings();
  const next: ApiSettings = {
    ...current,
    activeProvider: providerId,
  };
  saveApiSettings(next);
  return next;
};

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
  return getActiveProviderConfig().config.apiKey?.trim() || null;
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

export const extractProviderErrorMessage = (data: any, status?: number): string => {
  const rootData = Array.isArray(data) ? data[0] : data;
  const errObj = typeof rootData?.error === 'object' && rootData?.error !== null ? rootData.error : null;
  const rawMsg =
    errObj?.message ||
    (typeof rootData?.error === 'string' ? rootData.error : '') ||
    rootData?.message ||
    rootData?.detail ||
    rootData?.title ||
    '';

  const upstreamStatus = Number(errObj?.upstreamStatus || 0);
  const isCloudflareErr =
    Boolean(errObj?.cloudflareError) ||
    upstreamStatus >= 520 ||
    /cloudflare error 52\d/i.test(rawMsg);

  if (isCloudflareErr) {
    return (
      rawMsg ||
      `Server upstream provider tidak dapat dijangkau (Cloudflare Error ${upstreamStatus || status || 503}).`
    );
  }

  if (
    /^(Autentikasi gagal|Saldo\/kredit|Akses ditolak|Endpoint atau model tidak ditemukan|Batas kuota|Server upstream|Server provider|API Key untuk|Parameter "|Base URL|Format Base URL|Host Base URL|Server backend|Server proxy)/i.test(
      rawMsg
    )
  ) {
    return rawMsg;
  }

  if (status === 401 || /invalid.*api.?key|unauthorized|incorrect api key/i.test(rawMsg)) {
    return `Autentikasi gagal (401): API Key tidak valid atau belum aktif. ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 402 || /more credits|fewer max_tokens|insufficient.*balance|payment required/i.test(rawMsg)) {
    return `Saldo/kredit akun provider tidak mencukupi (402). ${rawMsg ? `(${rawMsg})` : ''}`.trim();
  }
  if (status === 403 || /permission_denied|forbidden/i.test(rawMsg)) {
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
  if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
    return 'Gagal menghubungi endpoint proxy server (/api/chat). Pastikan server backend aktif dan coba lagi.';
  }
  if (rawMsg) return rawMsg;
  if (status) return `Permintaan gagal dengan status HTTP ${status}.`;
  return 'Gagal terhubung ke server proxy AI (/api/chat).';
};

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

  if (text.includes('data:')) {
    let assembled = '';
    let lastModel = '';
    for (const line of text.split('\n')) {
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

export const callUnifiedChatProxy = async (params: {
  providerId: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  stream?: boolean;
  mode?: string;
  plugins?: unknown[];
  max_tokens?: number;
  temperature?: number;
}): Promise<globalThis.Response> => {
  const body = JSON.stringify({
    provider: params.providerId,
    baseUrl: normalizeBaseUrl(params.baseUrl),
    apiKey: params.apiKey,
    model: params.model,
    messages: params.messages,
    stream: Boolean(params.stream),
    mode: params.mode || 'normal',
    plugins: params.plugins,
    max_tokens: params.max_tokens,
    temperature: params.temperature,
  });

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    }
  }
  throw lastErr;
};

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

  try {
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
      return {
        success: false,
        models: [],
        message: 'Server proxy /api/proxy/models tidak merespons dengan JSON valid. Pastikan server backend aktif.',
      };
    }

    if (!res.ok) {
      return {
        success: false,
        models: [],
        message: extractProviderErrorMessage(parsed.data, res.status),
      };
    }

    const models: string[] = Array.isArray(parsed.data?.models) ? parsed.data.models : [];
    return {
      success: true,
      models,
      message: models.length > 0 ? `${models.length} model ditemukan.` : 'Daftar model kosong dari provider.',
    };
  } catch (err: any) {
    return {
      success: false,
      models: [],
      message: extractProviderErrorMessage(err?.message ? { message: err.message } : err, err?.status),
    };
  }
};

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

  try {
    const res = await callUnifiedChatProxy({
      providerId,
      baseUrl,
      apiKey,
      model,
      messages: [{ role: 'user', content: 'Ping test. Reply only with OK' }],
      stream: false,
      max_tokens: 32,
      mode: 'normal',
    });

    const parsed = await safeParseResponse(res);
    if (!isValidRelayResponse(res, parsed)) {
      return {
        success: false,
        message:
          'Endpoint backend /api/chat tidak mengembalikan respons JSON valid. Pastikan server backend aktif.',
      };
    }

    if (!res.ok) {
      return { success: false, message: extractProviderErrorMessage(parsed.data, res.status) };
    }

    const data = parsed.data;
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
