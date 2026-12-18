
export type ChatMode = 'normal' | 'thinking' | 'study' | 'search' | 'research';

export type ProviderId =
  | 'google_gemini'
  | 'openrouter'
  | 'sumopod'
  | 'nararouter'
  | 'maiarouter'
  | 'custom_proxy';

export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  shortName: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  apiKeyPlaceholder: string;
  baseUrlPlaceholder: string;
  modelPlaceholder: string;
  docsUrl?: string;
  docsLabel?: string;
  requiresBaseUrl: boolean;
  apiStyle: 'gemini' | 'openai';
}

export interface ApiSettings {
  activeProvider: ProviderId;
  providers: Record<ProviderId, ProviderConfig>;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode: ChatMode;
  timestamp: number;
  groundingUrls?: { uri: string; title: string }[];
  providerId?: ProviderId;
  modelUsed?: string;
  isError?: boolean;
  searchNotice?: string;
}

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}
