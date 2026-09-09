
import React, { useState, useEffect } from 'react';
import { Plus, MessageSquare, Trash2, History, FileDown, Layers, CheckCircle2, Key, ShieldCheck } from 'lucide-react';
import { Conversation } from '../types';
import { exportConversationToDocx } from '../services/exportDocx';
import { BrandLogo } from './BrandLogo';
import { getLocalApiKey, getApiKeySource, subscribeToApiKeyChanges, maskApiKey } from '../services/apiKeyStorage';

interface SidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  onNewChat: () => void;
  onSelectChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onOpenApiKeyModal?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  conversations,
  activeId,
  onNewChat,
  onSelectChat,
  onDeleteChat,
  onOpenApiKeyModal,
}) => {
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);
  const [localKey, setLocalKey] = useState<string | null>(getLocalApiKey());
  const [keySource, setKeySource] = useState<'local' | 'env' | 'none'>(getApiKeySource());

  useEffect(() => {
    const unsubscribe = subscribeToApiKeyChanges(() => {
      setLocalKey(getLocalApiKey());
      setKeySource(getApiKeySource());
    });
    return unsubscribe;
  }, []);

  const handleExport = async (e: React.MouseEvent, conv: Conversation) => {
    e.stopPropagation();
    if (conv.messages.length === 0) return;
    try {
      setDownloadingId(conv.id);
      await exportConversationToDocx(conv);
    } catch (err) {
      console.error('Gagal mengekspor riwayat:', err);
    } finally {
      setTimeout(() => setDownloadingId(null), 1000);
    }
  };

  return (
    <aside className="w-full bg-zinc-950 border-r border-zinc-800/80 flex flex-col h-full overflow-hidden select-none transition-all duration-300">
      {/* Brand Identity Header */}
      <div className="p-4 border-b border-zinc-900 flex flex-col gap-3">
        <BrandLogo size="sm" />
        
        {/* High-Contrast New Chat Action */}
        <button
          onClick={onNewChat}
          className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-zinc-200 active:bg-zinc-300 text-black rounded-xl font-semibold text-xs tracking-tight transition-all shadow-sm active:scale-[0.98]"
        >
          <Plus size={15} strokeWidth={2.5} />
          <span>Percakapan Baru</span>
        </button>

        {/* Local API Key Quick Setting Button in Sidebar */}
        <button
          type="button"
          onClick={onOpenApiKeyModal}
          title="Atur Kunci API Google Gemini Lokal"
          className="w-full flex items-center justify-between py-2 px-3 bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-800/80 hover:border-zinc-700 rounded-xl text-xs transition-all group"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Key size={13} className={keySource === 'local' ? 'text-emerald-400' : 'text-zinc-400 group-hover:text-white'} />
            <span className="truncate text-zinc-300 group-hover:text-white font-medium">Kunci API Gemini</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className={`w-2 h-2 rounded-full ${
              keySource === 'local' 
                ? 'bg-emerald-400' 
                : keySource === 'env' 
                  ? 'bg-amber-400' 
                  : 'bg-zinc-500 animate-pulse'
            }`} />
            <span className="font-mono text-[9px] text-zinc-400 uppercase">
              {keySource === 'local' ? 'Lokal' : keySource === 'env' ? 'Env' : 'Setel'}
            </span>
          </div>
        </button>
      </div>

      {/* History Header */}
      <div className="px-5 pt-4 pb-2 flex items-center justify-between">
        <h4 className="text-[10px] font-mono font-medium text-zinc-400 uppercase tracking-widest flex items-center gap-2">
          <History size={11} /> Riwayat ({conversations.length})
        </h4>
      </div>

      {/* Chat History List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar px-3 py-1 space-y-1">
        {conversations.length === 0 ? (
          <div className="text-center py-12 px-4">
            <div className="w-10 h-10 mx-auto mb-3 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-400">
              <MessageSquare size={16} />
            </div>
            <p className="text-zinc-400 text-xs font-medium">Belum ada percakapan</p>
            <p className="text-zinc-400 text-[11px] mt-1">Mulai diskusi baru kapan saja</p>
          </div>
        ) : (
          conversations
            .slice()
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((conv) => {
              const isActive = activeId === conv.id;
              const isDownloading = downloadingId === conv.id;
              
              return (
                <div
                  key={conv.id}
                  onClick={() => onSelectChat(conv.id)}
                  className={`group relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
                    isActive
                      ? 'bg-zinc-900 text-white border border-zinc-700/90 shadow-sm'
                      : 'text-zinc-400 hover:bg-zinc-900/60 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  <MessageSquare
                    size={14}
                    className={`shrink-0 transition-colors ${
                      isActive ? 'text-white' : 'text-zinc-400 group-hover:text-zinc-400'
                    }`}
                  />
                  
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="truncate text-xs font-medium leading-snug">
                      {conv.title || 'Percakapan Baru'}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400">
                      {conv.messages.length} pesan
                    </span>
                  </div>
                  
                  {/* Action Icons on hover */}
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {conv.messages.length > 0 && (
                      <button
                        onClick={(e) => handleExport(e, conv)}
                        title="Unduh percakapan ini ke format Word (.docx)"
                        className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white transition-colors"
                      >
                        {isDownloading ? (
                          <div className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin"></div>
                        ) : (
                          <FileDown size={13} />
                        )}
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteChat(conv.id);
                      }}
                      title="Hapus percakapan"
                      className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
        )}
      </div>

      {/* Monochrome Minimalist Footer */}
      <div className="p-3.5 border-t border-zinc-900 mt-auto bg-zinc-950/60 space-y-2">
        <div className="flex items-center justify-between px-2 py-2 rounded-lg bg-zinc-900/60 border border-zinc-800/80 text-[11px] text-zinc-400">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse"></span>
            <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-300">Ultra Monolith</span>
          </div>
          <span className="font-mono text-[10px] text-zinc-400">v2.5</span>
        </div>
      </div>
    </aside>
  );
};

