import { ProviderId, ProviderMeta, ProviderConfig, ApiSettings } from '../types';

export const PROVIDER_ORDER: ProviderId[] = [
  'google_gemini',
  'openrouter',
  'sumopod',
  'nararouter',
  'maiarouter',
  'custom_proxy',
];

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  google_gemini: {
    id: 'google_gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    description: 'API resmi Google AI Studio & Gemini SDK dengan dukungan Google Search grounding.',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-3.1-pro-preview',
      'gemini-3.5-flash-lite',
    ],
    apiKeyPlaceholder: 'AIzaSy...',
    baseUrlPlaceholder: 'https://generativelanguage.googleapis.com',
    modelPlaceholder: 'gemini-2.5-flash',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    docsLabel: 'Google AI Studio',
    requiresBaseUrl: false,
    apiStyle: 'gemini',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    description: 'Gateway terpadu untuk ratusan model AI (GPT, Claude, Gemini, DeepSeek, Llama).',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    suggestedModels: [
      'google/gemini-2.5-flash',
      'openai/gpt-4o-mini',
      'openai/gpt-4o',
      'anthropic/claude-3.5-sonnet',
      'deepseek/deepseek-chat-v3-0324',
      'meta-llama/llama-3.3-70b-instruct:free',
    ],
    apiKeyPlaceholder: 'sk-or-v1-...',
    baseUrlPlaceholder: 'https://openrouter.ai/api/v1',
    modelPlaceholder: 'google/gemini-2.5-flash',
    docsUrl: 'https://openrouter.ai/models',
    docsLabel: 'OpenRouter API & Models',
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
  sumopod: {
    id: 'sumopod',
    name: 'Sumopod',
    shortName: 'Sumopod',
    description: 'AI Gateway Indonesia berstandar OpenAI-compatible dengan Zero Data Retention.',
    defaultBaseUrl: 'https://ai.sumopod.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: [
      'gpt-4o-mini',
      'gpt-4o',
      'claude-3-5-sonnet',
      'gemini-2.5-flash',
      'deepseek-chat',
      'deepseek-reasoner',
    ],
    apiKeyPlaceholder: 'sk-...',
    baseUrlPlaceholder: 'https://ai.sumopod.com/v1',
    modelPlaceholder: 'gpt-4o-mini',
    docsUrl: 'https://sumopod.com/dashboard/ai/quickstart',
    docsLabel: 'Sumopod Quickstart & Models',
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
  nararouter: {
    id: 'nararouter',
    name: 'NaraRouter',
    shortName: 'NaraRouter',
    description: 'Multi-model AI gateway (router.bynara.id) dengan auto-routing cerdas.',
    defaultBaseUrl: 'https://router.bynara.id/v1',
    defaultModel: 'auto/bynara',
    suggestedModels: [
      'auto/bynara',
      'gpt-4o-mini',
      'claude-sonnet-5',
      'deepseek-v4.1-flash',
      'gemini-2.5-flash',
    ],
    apiKeyPlaceholder: 'sk-nry-...',
    baseUrlPlaceholder: 'https://router.bynara.id/v1',
    modelPlaceholder: 'auto/bynara',
    docsUrl: 'https://router.bynara.id/integrations',
    docsLabel: 'NaraRouter Integrations & Models',
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
  maiarouter: {
    id: 'maiarouter',
    name: 'Maia Router',
    shortName: 'Maia Router',
    description: 'Universal AI gateway (api.maiarouter.ai) dengan dukungan model maia/* dan auto.',
    defaultBaseUrl: 'https://api.maiarouter.ai/v1',
    defaultModel: 'maia/gemini-2.5-flash',
    suggestedModels: [
      'maia/gemini-2.5-flash',
      'maia-auto',
      'maia/gemini-3-flash-preview',
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
    ],
    apiKeyPlaceholder: 'sk-...',
    baseUrlPlaceholder: 'https://api.maiarouter.ai/v1',
    modelPlaceholder: 'maia/gemini-2.5-flash',
    docsUrl: 'https://maiarouter.ai',
    docsLabel: 'Maia Router Portal',
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
  custom_proxy: {
    id: 'custom_proxy',
    name: 'Custom Proxy',
    shortName: 'Custom Proxy',
    description: 'Hubungkan endpoint proxy OpenAI-compatible apa pun (LiteLLM, OneAPI, Ollama, CLIProxy).',
    defaultBaseUrl: '',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: [
      'gpt-4o-mini',
      'gpt-4o',
      'claude-sonnet-4-5',
      'gemini-2.5-flash',
      'deepseek-chat',
    ],
    apiKeyPlaceholder: 'sk-...',
    baseUrlPlaceholder: 'https://proxy-anda.com/v1',
    modelPlaceholder: 'gpt-4o-mini',
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
};

export const createDefaultProviderConfig = (providerId: ProviderId): ProviderConfig => {
  const meta = PROVIDERS[providerId];
  return {
    baseUrl: meta.defaultBaseUrl,
    model: meta.defaultModel,
    apiKey: '',
  };
};

export const createDefaultApiSettings = (): ApiSettings => ({
  activeProvider: 'google_gemini',
  providers: {
    google_gemini: createDefaultProviderConfig('google_gemini'),
    openrouter: createDefaultProviderConfig('openrouter'),
    sumopod: createDefaultProviderConfig('sumopod'),
    nararouter: createDefaultProviderConfig('nararouter'),
    maiarouter: createDefaultProviderConfig('maiarouter'),
    custom_proxy: createDefaultProviderConfig('custom_proxy'),
  },
});

/**
 * Normalize a user-entered Base URL cleanly.
 */
export const normalizeBaseUrl = (rawUrl: string): string => {
  let trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';

  // Remove trailing slashes
  trimmed = trimmed.replace(/\/+$/, '');

  // Prepend protocol if missing
  if (!/^https?:\/\//i.test(trimmed)) {
    const isLocal =
      trimmed.startsWith('localhost') ||
      trimmed.startsWith('127.0.0.1') ||
      trimmed.startsWith('192.168.') ||
      trimmed.startsWith('10.') ||
      trimmed.startsWith('0.0.0.0');
    trimmed = `${isLocal ? 'http' : 'https'}://${trimmed}`;
  }

  // Normalize common OpenRouter /api paste without /v1
  if (/^https?:\/\/(eu\.)?openrouter\.ai\/api$/i.test(trimmed)) {
    trimmed = `${trimmed}/v1`;
  }

  return trimmed;
};

/**
 * Determine whether a URL points to a local/private machine (which only browser can reach).
 */
export const isLocalhostUrl = (url: string): boolean => {
  if (!url) return false;
  try {
    const parsed = new URL(normalizeBaseUrl(url));
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      host.endsWith('.local')
    );
  } catch {
    return false;
  }
};

/**
 * Determine if Google Gemini provider should use OpenAI-compatible mode.
 * For official generativelanguage.googleapis.com, only /openai or /chat/completions is OpenAI-compatible;
 * /v1 or /v1beta stays native Gemini REST/SDK.
 */
export const isOpenAiCompatibleGeminiUrl = (baseUrl: string): boolean => {
  const normalized = normalizeBaseUrl(baseUrl).toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('generativelanguage.googleapis.com')) {
    return normalized.endsWith('/openai') || normalized.endsWith('/chat/completions');
  }
  return (
    normalized.endsWith('/openai') ||
    normalized.endsWith('/v1') ||
    normalized.endsWith('/chat/completions')
  );
};

/**
 * Build OpenAI-compatible chat completions endpoint URL from a Base URL.
 */
export const buildChatCompletionsUrl = (baseUrl: string): string => {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return '';
  if (normalized.toLowerCase().endsWith('/chat/completions')) {
    return normalized;
  }
  if (normalized.toLowerCase().endsWith('/models')) {
    return normalized.replace(/\/models$/i, '/chat/completions');
  }
  return `${normalized}/chat/completions`;
};

/**
 * Build OpenAI-compatible models list endpoint URL from a Base URL.
 */
export const buildModelsUrl = (baseUrl: string): string => {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return '';
  if (normalized.toLowerCase().endsWith('/chat/completions')) {
    return normalized.replace(/\/chat\/completions$/i, '/models');
  }
  if (normalized.toLowerCase().endsWith('/models')) {
    return normalized;
  }
  return `${normalized}/models`;
};
