import React, { useState, useEffect, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatInput } from './components/ChatInput';
import { MessageList } from './components/MessageList';
import { BrandLogo } from './components/BrandLogo';
import { ApiKeyModal } from './components/ApiKeyModal';
import { Conversation, Message, ChatMode, ProviderId } from './types';
import { sendAiChatMessage } from './services/geminiService';
import { exportConversationToDocx } from './services/exportDocx';
import {
  hasConfiguredApiKey,
  getApiKeySource,
  getActiveProviderConfig,
  subscribeToApiKeyChanges,
} from './services/apiKeyStorage';
import { PROVIDERS } from './services/providers';
import { Menu, FileDown, Check, SlidersHorizontal } from 'lucide-react';

const App: React.FC = () => {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [currentMode, setCurrentMode] = useState<ChatMode>('normal');
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [hasApiKey, setHasApiKey] = useState<boolean>(hasConfiguredApiKey());
  const [apiKeySource, setApiKeySource] = useState<'local' | 'env' | 'none'>(getApiKeySource());
  const [activeProviderId, setActiveProviderId] = useState<ProviderId>(
    () => getActiveProviderConfig().providerId
  );
  const [activeModelName, setActiveModelName] = useState<string>(
    () => getActiveProviderConfig().config.model || PROVIDERS[getActiveProviderConfig().providerId].defaultModel
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncState = () => {
      setHasApiKey(hasConfiguredApiKey());
      setApiKeySource(getApiKeySource());
      const active = getActiveProviderConfig();
      setActiveProviderId(active.providerId);
      setActiveModelName(active.config.model || PROVIDERS[active.providerId].defaultModel);
    };
    const unsubscribe = subscribeToApiKeyChanges(syncState);
    return unsubscribe;
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem('ultra_chat_history_v2');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setConversations(parsed);
        if (parsed.length > 0) setActiveId(parsed[0].id);
      } catch (e) {
        console.error('Failed to load history', e);
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('ultra_chat_history_v2', JSON.stringify(conversations));
  }, [conversations]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [activeId, conversations, isLoading]);

  const activeConversation = conversations.find((c) => c.id === activeId);

  const handleNewChat = () => {
    const newId = Date.now().toString();
    const newConv: Conversation = {
      id: newId,
      title: 'Percakapan Baru',
      messages: [],
      updatedAt: Date.now(),
    };
    setConversations((prev) => [newConv, ...prev]);
    setActiveId(newId);
    if (window.innerWidth < 1024) setIsSidebarOpen(false);
  };

  const handleDeleteChat = (id: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const handleSendMessage = async (content: string, mode: ChatMode) => {
    setCurrentMode(mode);
    let currentId = activeId;
    let currentConv = activeConversation;

    if (!currentConv) {
      const newId = Date.now().toString();
      currentId = newId;
      currentConv = {
        id: newId,
        title: content.substring(0, 30),
        messages: [],
        updatedAt: Date.now(),
      };
      setConversations((prev) => [currentConv!, ...prev]);
      setActiveId(newId);
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      content,
      mode,
      timestamp: Date.now(),
    };

    setConversations((prev) =>
      prev.map((c) =>
        c.id === currentId
          ? {
              ...c,
              messages: [...c.messages, userMsg],
              updatedAt: Date.now(),
              title:
                c.messages.length === 0
                  ? content.length > 30
                    ? content.substring(0, 30) + '...'
                    : content
                  : c.title,
            }
          : c
      )
    );

    setIsLoading(true);

    try {
      if (!hasConfiguredApiKey()) {
        setIsApiKeyModalOpen(true);
        const providerName = PROVIDERS[getActiveProviderConfig().providerId].name;
        throw new Error(
          `Konfigurasi API untuk ${providerName} belum lengkap. Silakan atur Base URL, Model AI Chat, dan API Key melalui menu Settings.`
        );
      }

      const history = currentConv.messages.map((m) => ({ role: m.role, content: m.content }));
      const assistantMsgId = (Date.now() + 1).toString();
      let streamedCreated = false;

      const response = await sendAiChatMessage(content, mode, history, {
        stream: mode !== 'search',
        onChunk: (_delta, accumulated) => {
          if (!streamedCreated) {
            streamedCreated = true;
            setIsLoading(false);
            const initialMsg: Message = {
              id: assistantMsgId,
              role: 'assistant',
              content: accumulated,
              mode,
              timestamp: Date.now(),
              providerId: activeProviderId,
              modelUsed: activeModelName,
            };
            setConversations((prev) =>
              prev.map((c) =>
                c.id === currentId
                  ? { ...c, messages: [...c.messages, initialMsg], updatedAt: Date.now() }
                  : c
              )
            );
          } else {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === currentId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: accumulated } : m
                      ),
                      updatedAt: Date.now(),
                    }
                  : c
              )
            );
          }
        },
      });

      const assistantMsg: Message = {
        id: assistantMsgId,
        role: 'assistant',
        content: response.text,
        mode,
        timestamp: Date.now(),
        groundingUrls: response.groundingUrls,
        providerId: response.providerId,
        modelUsed: response.modelUsed,
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== currentId) return c;
          if (streamedCreated) {
            return {
              ...c,
              messages: c.messages.map((m) => (m.id === assistantMsgId ? assistantMsg : m)),
              updatedAt: Date.now(),
            };
          }
          return { ...c, messages: [...c.messages, assistantMsg], updatedAt: Date.now() };
        })
      );
    } catch (error: any) {
      const errorMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content:
          error?.message ||
          'Sistem mengalami kendala teknis. Pastikan konfigurasi Base URL, Model AI Chat, dan API Key sudah benar.',
        mode,
        timestamp: Date.now(),
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === currentId ? { ...c, messages: [...c.messages, errorMsg] } : c
        )
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleExportFullConversation = async () => {
    if (!activeConversation || activeConversation.messages.length === 0) return;
    try {
      setIsExportingDocx(true);
      await exportConversationToDocx(activeConversation);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 3000);
    } catch (err) {
      console.error('Gagal mengekspor percakapan:', err);
    } finally {
      setIsExportingDocx(false);
    }
  };

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100 overflow-hidden font-sans selection:bg-white selection:text-black">
      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
      />

      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-30 lg:hidden transition-opacity duration-300"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      <div
        className={`fixed lg:relative z-40 h-full transition-all duration-300 ease-in-out ${
          isSidebarOpen ? 'translate-x-0 w-72' : '-translate-x-full w-0'
        }`}
      >
        <Sidebar
          conversations={conversations}
          activeId={activeId}
          onNewChat={handleNewChat}
          onSelectChat={(id) => {
            setActiveId(id);
            if (window.innerWidth < 1024) setIsSidebarOpen(false);
          }}
          onDeleteChat={handleDeleteChat}
          onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        />
      </div>

      <div className="flex-1 flex flex-col relative min-w-0 bg-zinc-950">
        <header className="h-16 border-b border-zinc-800/80 flex items-center justify-between gap-4 px-4 sm:px-6 bg-zinc-950/90 backdrop-blur-xl sticky top-0 z-30 select-none">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <button
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              title="Buka / Tutup Menu"
              className="p-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-xl text-zinc-300 hover:text-white transition-colors shrink-0"
            >
              <Menu size={16} />
            </button>

            <div className="flex items-center gap-3 min-w-0">
              {!isSidebarOpen && (
                <BrandLogo size="sm" showText={false} className="hidden lg:flex" />
              )}

              <div className="min-w-0">
                <h2 className="font-semibold text-white text-xs sm:text-sm tracking-tight truncate max-w-[160px] sm:max-w-[280px]">
                  {activeConversation?.title || 'Gemini Ultra Chat'}
                </h2>
                <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5 max-w-[200px] sm:max-w-[320px]">
                  {PROVIDERS[activeProviderId].name} · {activeModelName}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={() => setIsApiKeyModalOpen(true)}
              title="Pengaturan Provider, Base URL, Model AI Chat & API Key"
              className="flex items-center gap-2 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 hover:border-zinc-600 text-zinc-200 hover:text-white rounded-xl text-xs font-medium transition-all shadow-sm active:scale-95 whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal
                size={13}
                className={apiKeySource !== 'none' || activeProviderId === 'custom_proxy' ? 'text-emerald-400' : 'text-zinc-400'}
              />
              <span className="hidden sm:inline">Settings API</span>
              <span className="sm:hidden">Settings</span>
              <span
                className={`w-2 h-2 rounded-full ${
                  apiKeySource === 'local'
                    ? 'bg-emerald-400'
                    : apiKeySource === 'env'
                      ? 'bg-amber-400'
                      : 'bg-zinc-500'
                }`}
              />
            </button>

            {activeConversation && activeConversation.messages.length > 0 && (
              <button
                onClick={handleExportFullConversation}
                disabled={isExportingDocx}
                title="Unduh seluruh riwayat chat dan referensi ke file Word .docx"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 hover:border-zinc-600 text-white rounded-xl text-xs font-mono font-medium transition-all shadow-sm active:scale-95 whitespace-nowrap shrink-0"
              >
                {isExportingDocx ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span className="hidden sm:inline">Membuat...</span>
                  </>
                ) : exportSuccess ? (
                  <>
                    <Check size={14} className="text-white" />
                    <span className="hidden sm:inline">Tersimpan!</span>
                  </>
                ) : (
                  <>
                    <FileDown size={14} />
                    <span className="hidden sm:inline">Ekspor .DOCX</span>
                  </>
                )}
              </button>
            )}

            <div className="w-8 h-8 rounded-xl bg-white text-black font-semibold text-xs flex items-center justify-center border border-zinc-200 select-none shadow-sm shrink-0">
              GU
            </div>
          </div>
        </header>

        <main
          ref={scrollRef}
          className="flex-1 overflow-y-auto custom-scrollbar relative bg-zinc-950"
        >
          <div className="max-w-4xl mx-auto h-full flex flex-col relative z-10">
            <MessageList
              messages={activeConversation?.messages || []}
              isLoading={isLoading}
              activeMode={currentMode}
              chatTitle={activeConversation?.title}
              onQuickAction={handleSendMessage}
              onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
              hasApiKey={hasApiKey}
              apiKeySource={apiKeySource}
              activeProviderName={PROVIDERS[activeProviderId].name}
              activeModelName={activeModelName}
            />
          </div>
        </main>

        <div className="bg-gradient-to-t from-zinc-950 via-zinc-950/95 to-transparent pt-6">
          <ChatInput onSendMessage={handleSendMessage} disabled={isLoading} />
        </div>
      </div>
    </div>
  );
};

export default App;
