import React, { useState, useEffect, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatInput } from './components/ChatInput';
import { MessageList } from './components/MessageList';
import { BrandLogo } from './components/BrandLogo';
import { ApiKeyModal } from './components/ApiKeyModal';
import { Conversation, Message, ChatMode } from './types';
import { getGeminiResponse } from './services/geminiService';
import { exportConversationToDocx } from './services/exportDocx';
import { hasConfiguredApiKey, getApiKeySource, subscribeToApiKeyChanges } from './services/apiKeyStorage';
import { Menu, FileDown, Check, Sparkles, Key } from 'lucide-react';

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
  const scrollRef = useRef<HTMLDivElement>(null);

  // Sync API Key status
  useEffect(() => {
    const unsubscribe = subscribeToApiKeyChanges(() => {
      setHasApiKey(hasConfiguredApiKey());
      setApiKeySource(getApiKeySource());
    });
    return unsubscribe;
  }, []);

  // Persistence
  useEffect(() => {
    const saved = localStorage.getItem('ultra_chat_history_v2');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setConversations(parsed);
        if (parsed.length > 0) setActiveId(parsed[0].id);
      } catch (e) {
        console.error("Failed to load history", e);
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
        behavior: 'smooth'
      });
    }
  }, [activeId, conversations, isLoading]);

  const activeConversation = conversations.find(c => c.id === activeId);

  const handleNewChat = () => {
    const newId = Date.now().toString();
    const newConv: Conversation = {
      id: newId,
      title: 'Percakapan Baru',
      messages: [],
      updatedAt: Date.now()
    };
    setConversations(prev => [newConv, ...prev]);
    setActiveId(newId);
    if (window.innerWidth < 1024) setIsSidebarOpen(false);
  };

  const handleDeleteChat = (id: string) => {
    setConversations(prev => prev.filter(c => c.id !== id));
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
        updatedAt: Date.now()
      };
      setConversations(prev => [currentConv!, ...prev]);
      setActiveId(newId);
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      content,
      mode,
      timestamp: Date.now()
    };

    setConversations(prev => prev.map(c => 
      c.id === currentId 
        ? { 
            ...c, 
            messages: [...c.messages, userMsg], 
            updatedAt: Date.now(), 
            title: c.messages.length === 0 ? (content.length > 30 ? content.substring(0, 30) + '...' : content) : c.title 
          } 
        : c
    ));

    setIsLoading(true);

    try {
      if (!hasConfiguredApiKey()) {
        setIsApiKeyModalOpen(true);
        throw new Error(
          "Kunci API Google Gemini lokal belum diatur. Silakan masukkan Google Gemini API Key Anda melalui jendela pengaturan yang telah dibuka."
        );
      }

      const history = currentConv.messages.map(m => ({ role: m.role, content: m.content }));
      const response = await getGeminiResponse(content, mode, history);
      
      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: response.text,
        mode,
        timestamp: Date.now(),
        groundingUrls: response.groundingUrls
      };

      setConversations(prev => prev.map(c => 
        c.id === currentId 
          ? { ...c, messages: [...c.messages, assistantMsg], updatedAt: Date.now() } 
          : c
      ));
    } catch (error: any) {
      const errorMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: error?.message || "Sistem mengalami kendala teknis. Pastikan koneksi internet stabil atau coba gunakan mode lain.",
        mode,
        timestamp: Date.now()
      };
      setConversations(prev => prev.map(c => 
        c.id === currentId ? { ...c, messages: [...c.messages, errorMsg] } : c
      ));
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
      {/* API Key Modal */}
      <ApiKeyModal 
        isOpen={isApiKeyModalOpen} 
        onClose={() => setIsApiKeyModalOpen(false)} 
      />

      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-30 lg:hidden transition-opacity duration-300"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar Component */}
      <div className={`
        fixed lg:relative z-40 h-full transition-all duration-300 ease-in-out
        ${isSidebarOpen ? 'translate-x-0 w-72' : '-translate-x-full w-0'}
      `}>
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

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col relative min-w-0 bg-zinc-950">
        {/* Sleek Monochrome Header */}
        <header className="h-16 border-b border-zinc-800/80 flex items-center justify-between px-4 sm:px-6 bg-zinc-950/90 backdrop-blur-xl sticky top-0 z-30 select-none">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
             <button 
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                title="Buka / Tutup Menu"
                className="p-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 rounded-xl text-zinc-300 hover:text-white transition-colors shrink-0"
             >
                <Menu size={16} />
             </button>

             {/* Brand Logo in header when sidebar is closed on desktop or on mobile */}
             <div className="flex items-center gap-3 min-w-0">
               {!isSidebarOpen && (
                 <BrandLogo size="sm" showText={false} className="hidden lg:flex" />
               )}

               <div className="min-w-0">
                 <h2 className="font-semibold text-white text-xs sm:text-sm tracking-tight truncate max-w-[150px] sm:max-w-[280px]">
                   {activeConversation?.title || "Gemini Ultra Studio"}
                 </h2>
                 <div className="flex items-center gap-1.5 mt-0.5">
                   <div className="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></div>
                   <span className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest truncate">
                     Monolith Engine Active
                   </span>
                 </div>
               </div>
             </div>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Local Gemini API Key Setting Action in Header */}
            <button
              onClick={() => setIsApiKeyModalOpen(true)}
              title="Kelola Kunci API Google Gemini Lokal"
              className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 hover:border-zinc-600 text-zinc-200 hover:text-white rounded-xl text-xs font-mono font-medium transition-all shadow-sm active:scale-95"
            >
              <Key size={13} className={apiKeySource === 'local' ? 'text-emerald-400' : 'text-zinc-400'} />
              <span className="hidden sm:inline">Kunci API</span>
              <span className={`w-2 h-2 rounded-full ${
                apiKeySource === 'local' 
                  ? 'bg-emerald-400' 
                  : apiKeySource === 'env' 
                    ? 'bg-amber-400' 
                    : 'bg-zinc-500 animate-pulse'
              }`}></span>
            </button>

            {/* Download Full Conversation DOCX */}
            {activeConversation && activeConversation.messages.length > 0 && (
              <button
                onClick={handleExportFullConversation}
                disabled={isExportingDocx}
                title="Unduh seluruh riwayat chat dan referensi ke file Word .docx"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 hover:border-zinc-600 text-white rounded-xl text-xs font-mono font-medium transition-all shadow-sm active:scale-95"
              >
                {isExportingDocx ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span className="hidden sm:inline">Membuat DOCX...</span>
                  </>
                ) : exportSuccess ? (
                  <>
                    <Check size={14} className="text-white" />
                    <span className="text-white hidden sm:inline">Tersimpan!</span>
                  </>
                ) : (
                  <>
                    <FileDown size={14} />
                    <span>Ekspor .DOCX</span>
                  </>
                )}
              </button>
            )}

            {/* Monochrome Pro Tag */}
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-zinc-900 border border-zinc-800 rounded-lg text-zinc-300 font-mono text-[10px] uppercase tracking-wider">
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-400"></span>
              <span>Ultra v2.5</span>
            </div>
            
            {/* User Profile Monogram in Black & White */}
            <div className="w-8 h-8 rounded-xl bg-white text-black font-semibold text-xs flex items-center justify-center border border-zinc-200 select-none shadow-sm">
              GU
            </div>
          </div>
        </header>

        {/* Chat Canvas Area */}
        <main 
          ref={scrollRef}
          className="flex-1 overflow-y-auto custom-scrollbar relative bg-zinc-950 bg-grid-pattern"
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
            />
          </div>
        </main>

        {/* Dynamic Chat Input */}
        <div className="bg-gradient-to-t from-zinc-950 via-zinc-950/95 to-transparent pt-6">
          <ChatInput onSendMessage={handleSendMessage} disabled={isLoading} />
        </div>
      </div>
    </div>
  );
};

export default App;
