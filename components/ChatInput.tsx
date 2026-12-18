import React, { useState, useRef, useEffect } from 'react';
import { ArrowUp, Brain, Search, BookOpen, Microscope, Zap, SlidersHorizontal, Check } from 'lucide-react';
import { ChatMode, ProviderId } from '../types';
import { getActiveProviderConfig, subscribeToApiKeyChanges } from '../services/apiKeyStorage';
import { PROVIDERS } from '../services/providers';

interface ChatInputProps {
  onSendMessage: (content: string, mode: ChatMode) => void;
  disabled?: boolean;
  onOpenSettings?: () => void;
}

export const ChatInput: React.FC<ChatInputProps> = ({ onSendMessage, disabled, onOpenSettings }) => {
  const [input, setInput] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [selectedMode, setSelectedMode] = useState<ChatMode>('normal');
  const [providerId, setProviderId] = useState<ProviderId>(() => getActiveProviderConfig().providerId);
  const [modelName, setModelName] = useState<string>(() => getActiveProviderConfig().config.model);
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const sync = () => {
      const active = getActiveProviderConfig();
      setProviderId(active.providerId);
      setModelName(active.config.model || PROVIDERS[active.providerId].defaultModel);
    };
    return subscribeToApiKeyChanges(sync);
  }, []);

  const modes: { id: ChatMode; label: string; icon: React.ReactNode; desc: string; badge: string }[] = [
    { id: 'normal', label: 'Standar Cepat', icon: <Zap size={15} />, desc: 'Respon responsif, efisien & ringkas', badge: 'Flash' },
    { id: 'thinking', label: 'Penalaran Berpikir', icon: <Brain size={15} />, desc: 'Langkah logika mendalam & problem solving', badge: 'Reasoning' },
    { id: 'search', label: 'Pencarian Web', icon: <Search size={15} />, desc: 'Informasi terkini & link website referensi', badge: 'Web Search' },
    { id: 'study', label: 'Studi Akademik', icon: <BookOpen size={15} />, desc: 'Pedagogi terstruktur, edukasi & teori', badge: 'Tutor' },
    { id: 'research', label: 'Riset Mendalam', icon: <Microscope size={15} />, desc: 'Sintesis komprehensif, multi-perspektif', badge: 'Synthesis' },
  ];

  const handleSend = () => {
    if (input.trim() && !disabled) {
      onSendMessage(input, selectedMode);
      setInput('');
      setShowOptions(false);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowOptions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activeMode = modes.find(m => m.id === selectedMode) || modes[0];
  const activeProviderName = PROVIDERS[providerId].shortName;

  return (
    <div className="max-w-4xl mx-auto w-full px-4 pb-6 pt-1" ref={containerRef}>
      <div className="relative">
        {/* Mode Selector Popover */}
        {showOptions && (
          <div className="absolute bottom-full left-0 mb-3 bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl p-2 w-80 animate-in fade-in slide-in-from-bottom-2 duration-200 z-50">
            <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 mb-1">
              <span className="text-[11px] font-medium text-zinc-300">
                Pilih Mode Percakapan
              </span>
              <span className="text-[11px] font-mono text-zinc-400">5 Mode</span>
            </div>
            
            <div className="space-y-1">
              {modes.map((mode) => {
                const isSelected = selectedMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setSelectedMode(mode.id);
                      setShowOptions(false);
                    }}
                    className={`w-full flex items-center justify-between p-2.5 rounded-xl text-left transition-all ${
                      isSelected 
                        ? 'bg-zinc-800 text-white border border-zinc-700' 
                        : 'hover:bg-zinc-800/60 text-zinc-400 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`p-2 rounded-lg shrink-0 ${
                        isSelected ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-300'
                      }`}>
                        {mode.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-semibold truncate text-zinc-100">{mode.label}</p>
                          <span className="font-mono text-[10px] text-zinc-400">
                            · {mode.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 truncate mt-0.5">{mode.desc}</p>
                      </div>
                    </div>

                    {isSelected && (
                      <Check size={14} className="text-white shrink-0 ml-2" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Floating Command Bar Input */}
        <div className="bg-zinc-900/90 backdrop-blur-xl border border-zinc-800/90 focus-within:border-zinc-500/80 rounded-2xl shadow-2xl transition-all">
          <div className="flex items-end px-3.5 py-2.5 gap-2.5">
            {/* Mode Toggle Button */}
            <button
              type="button"
              onClick={() => setShowOptions(!showOptions)}
              title="Ganti mode AI"
              className="mb-1 flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white border border-zinc-700/70 text-xs font-medium transition-colors shrink-0 select-none whitespace-nowrap"
            >
              <span className="text-zinc-300">{activeMode.icon}</span>
              <span className="text-[11px] font-medium hidden sm:inline">{activeMode.label}</span>
              <SlidersHorizontal size={11} className="text-zinc-400 ml-0.5" />
            </button>

            {/* Expanding Textarea */}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder={`Tanyakan apa saja via ${activeProviderName} (${activeMode.label})...`}
              className="flex-1 bg-transparent border-none focus:ring-0 text-zinc-100 placeholder-zinc-500 text-sm leading-relaxed resize-none max-h-48 py-2 px-1 focus:outline-none"
              rows={1}
              disabled={disabled}
            />

            {/* High-Contrast Send Button */}
            <button
              type="button"
              onClick={handleSend}
              disabled={!input.trim() || disabled}
              title="Kirim pesan"
              className="mb-0.5 p-2.5 rounded-xl bg-white hover:bg-zinc-200 active:bg-zinc-300 disabled:bg-zinc-800 disabled:text-zinc-600 text-black transition-all shadow-sm active:scale-95 shrink-0 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
            >
              <ArrowUp size={16} strokeWidth={2.5} />
            </button>
          </div>

          {/* Bottom metadata strip (clean unboxed text) */}
          <div className="px-4 py-1.5 border-t border-zinc-800/50 flex items-center justify-between gap-3 text-[11px] text-zinc-400 font-mono">
            <button
              type="button"
              onClick={onOpenSettings}
              className="truncate hover:text-zinc-200 transition-colors text-left"
              title="Klik untuk mengganti Provider atau Model AI Chat"
            >
              {activeProviderName} · {modelName}
            </button>
            <span className="hidden sm:inline shrink-0 text-zinc-500">
              Enter kirim · Shift+Enter baris baru
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
