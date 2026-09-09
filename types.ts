
export type ChatMode = 'normal' | 'thinking' | 'study' | 'search' | 'research';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode: ChatMode;
  timestamp: number;
  groundingUrls?: { uri: string; title: string }[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}
