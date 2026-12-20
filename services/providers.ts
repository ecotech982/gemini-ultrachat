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
    defaultModel: 'gemini-helium',
    suggestedModels: [
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
    ],
    apiKeyPlaceholder: 'AIzaSy...',
    baseUrlPlaceholder: 'https://generativelanguage.googleapis.com',
    modelPlaceholder: 'gemini-helium',
    docsLinks: [
      { label: 'Google AI Studio API Key', url: 'https://aistudio.google.com/app/apikey' },
    ],
    requiresBaseUrl: false,
    apiStyle: 'gemini',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    description: 'Gateway terpadu untuk ratusan model AI (Gemini, GPT, Claude, DeepSeek, Llama).',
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
    docsLinks: [
      { label: 'OpenRouter API', url: 'https://openrouter.ai/api' },
      { label: 'Daftar Model', url: 'https://openrouter.ai/models' },
    ],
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
    docsLinks: [
      { label: 'Quickstart', url: 'https://sumopod.com/dashboard/ai/quickstart' },
      { label: 'Daftar Model', url: 'https://sumopod.com/dashboard/ai/models' },
    ],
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
    docsLinks: [
      { label: 'Integrations', url: 'https://router.bynara.id/integrations' },
      { label: 'Daftar Model', url: 'https://router.bynara.id/models' },
    ],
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
    docsLinks: [
      { label: 'Maia Router Portal', url: 'https://maiarouter.ai' },
    ],
    requiresBaseUrl: true,
    apiStyle: 'openai',
  },
  custom_proxy: {
    id: 'custom_proxy',
    name: 'Custom Proxy',
    shortName: 'Custom Proxy',
    description: 'Hubungkan endpoint proxy OpenAI-compatible apa pun (LiteLLM, OneAPI, CLIProxy).',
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
    docsLinks: [],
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

export const normalizeBaseUrl = (rawUrl: string): string => {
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
