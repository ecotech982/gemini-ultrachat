import React, { useState, useEffect } from 'react';
import { Plus, MessageSquare, Trash2, History, FileDown, SlidersHorizontal } from 'lucide-react';
import { Conversation, ProviderId } from '../types';
import { exportConversationToDocx } from '../services/exportDocx';
import { BrandLogo } from './BrandLogo';
import { getActiveProviderConfig, hasConfiguredApiKey, subscribeToApiKeyChanges } from '../services/apiKeyStorage';
import { PROVIDERS } from '../services/providers';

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
  const [activeProvider, setActiveProvider] = useState<ProviderId>(() => getActiveProviderConfig().providerId);
  const [activeModel, setActiveModel] = useState<string>(() => getActiveProviderConfig().config.model);
  const [isReady, setIsReady] = useState<boolean>(() => hasConfiguredApiKey());

  useEffect(() => {
    const sync = () => {
      const cfg = getActiveProviderConfig();
      setActiveProvider(cfg.providerId);
      setActiveModel(cfg.config.model || PROVIDERS[cfg.providerId].defaultModel);
      setIsReady(hasConfiguredApiKey());
    };
    const unsubscribe = subscribeToApiKeyChanges(sync);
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

  const providerMeta = PROVIDERS[activeProvider];

  return (
    <aside className="w-full bg-zinc-950 border-r border-zinc-800/80 flex flex-col h-full overflow-hidden select-none transition-all duration-300">
      {/* Brand Identity Header */}
      <div className="p-4 border-b border-zinc-900 flex flex-col gap-3">
        <BrandLogo size="sm" />
        
        {/* High-Contrast New Chat Action */}
        <button
          onClick={onNewChat}
          className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-zinc-200 active:bg-zinc-300 text-black rounded-xl font-semibold text-xs tracking-tight transition-all shadow-sm active:scale-[0.98] whitespace-nowrap shrink-0"
        >
          <Plus size={15} strokeWidth={2.5} />
          <span>Percakapan Baru</span>
        </button>

        {/* Provider & Custom API Quick Setting Button in Sidebar */}
        <button
          type="button"
          onClick={onOpenApiKeyModal}
          title="Atur Provider, Base URL, Model AI Chat, dan API Key"
          className="w-full flex items-center justify-between py-2.5 px-3 bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-800/80 hover:border-zinc-700 rounded-xl text-xs transition-all group gap-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal size={13} className={isReady ? 'text-emerald-400 shrink-0' : 'text-zinc-400 group-hover:text-white shrink-0'} />
            <div className="min-w-0 text-left">
              <div className="truncate text-zinc-200 group-hover:text-white font-medium text-xs">
                Settings API · {providerMeta.shortName}
              </div>
              <div className="truncate text-[10px] font-mono text-zinc-400">
                {activeModel}
              </div>
            </div>
          </div>

          <span className={`font-mono text-[10px] shrink-0 ${isReady ? 'text-emerald-400' : 'text-amber-400'}`}>
            {isReady ? 'Siap' : 'Setel'}
          </span>
        </button>
      </div>

      {/* History Header */}
      <div className="px-5 pt-4 pb-2 flex items-center justify-between">
        <h4 className="text-[11px] font-medium text-zinc-400 flex items-center gap-2">
          <History size={12} /> Riwayat ({conversations.length})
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
                    <span className="text-[10px] font-mono tabular-nums text-zinc-400">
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

      {/* Minimalist Footer */}
      <div className="p-3.5 border-t border-zinc-900 mt-auto bg-zinc-950/60">
        <div className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-zinc-900/50 border border-zinc-800/70 text-[11px] text-zinc-400">
          <span className="truncate">6 Provider AI Ready</span>
          <span className="font-mono text-[10px] text-zinc-400 shrink-0">Lokal</span>
        </div>
      </div>
    </aside>
  );
};
