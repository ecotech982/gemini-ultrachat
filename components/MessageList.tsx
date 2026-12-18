import React, { useState } from 'react';
import { Message, ChatMode } from '../types';
import { 
  Brain, Search, BookOpen, Microscope, Zap, User, ExternalLink, 
  ShieldCheck, ArrowRight, Globe, Link2, AlertCircle,
  Copy, Check, FileText, Download, Terminal, Sparkles, Key
} from 'lucide-react';
import { exportMessageToDocx, formatMessageForCopy } from '../services/exportDocx';
import { BrandLogo } from './BrandLogo';

import { PROVIDERS } from '../services/providers';

interface MessageListProps {
  messages: Message[];
  isLoading: boolean;
  activeMode: ChatMode;
  chatTitle?: string;
  onQuickAction: (text: string, mode: ChatMode) => void;
  onOpenApiKeyModal?: () => void;
  hasApiKey?: boolean;
  apiKeySource?: 'local' | 'env' | 'none';
  activeProviderName?: string;
  activeModelName?: string;
}

const ModeBadge: React.FC<{ mode: ChatMode }> = ({ mode }) => {
  const getModeDetails = (m: ChatMode) => {
    switch (m) {
      case 'thinking': return { label: 'Penalaran Berpikir', icon: <Brain size={12} /> };
      case 'search': return { label: 'Pencarian Google', icon: <Search size={12} /> };
      case 'study': return { label: 'Studi Akademik', icon: <BookOpen size={12} /> };
      case 'research': return { label: 'Riset Mendalam', icon: <Microscope size={12} /> };
      default: return { label: 'Flash Mode', icon: <Zap size={12} /> };
    }
  };

  const details = getModeDetails(mode);

  return (
    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700/80 text-zinc-300 font-mono text-[10px]">
      <span className="text-zinc-400">{details.icon}</span>
      <span>{details.label}</span>
    </div>
  );
};

export const MessageList: React.FC<MessageListProps> = ({ 
  messages, 
  isLoading, 
  activeMode, 
  chatTitle,
  onQuickAction,
  onOpenApiKeyModal,
  hasApiKey,
  apiKeySource,
  activeProviderName = 'Google Gemini',
  activeModelName = 'gemini-2.5-flash'
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedWithRefsId, setCopiedWithRefsId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [copiedCodeIndex, setCopiedCodeIndex] = useState<string | null>(null);

  const handleCopyText = async (msg: Message, includeRefs: boolean = false) => {
    try {
      const textToCopy = formatMessageForCopy(msg, includeRefs);
      await navigator.clipboard.writeText(textToCopy);
      
      if (includeRefs) {
        setCopiedWithRefsId(msg.id);
        setTimeout(() => setCopiedWithRefsId(null), 2000);
      } else {
        setCopiedId(msg.id);
        setTimeout(() => setCopiedId(null), 2000);
      }
    } catch (err) {
      console.error('Gagal menyalin teks:', err);
    }
  };

  const handleCopyCode = async (code: string, id: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIndex(id);
      setTimeout(() => setCopiedCodeIndex(null), 2000);
    } catch (err) {
      console.error('Gagal menyalin kode:', err);
    }
  };

  const handleExportDocx = async (msg: Message, index: number) => {
    try {
      setExportingId(msg.id);
      let userPrompt: string | undefined = undefined;
      for (let i = index - 1; i >= 0; i--) {
        if (messages[i].role === 'user') {
          userPrompt = messages[i].content;
          break;
        }
      }
      await exportMessageToDocx(msg, userPrompt, chatTitle);
    } catch (err) {
      console.error('Gagal mengekspor DOCX:', err);
    } finally {
      setExportingId(null);
    }
  };

  // Render markdown-like text content cleanly
  const renderFormattedContent = (content: string, msgId: string) => {
    // Check for code blocks
    const codeBlockRegex = /```([a-zA-Z]*)\n([\s\S]*?)```/g;
    const parts = [];
    let lastIndex = 0;
    let match;
    let blockCount = 0;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      // Push text before code block
      if (match.index > lastIndex) {
        parts.push({
          type: 'text',
          content: content.substring(lastIndex, match.index),
          id: `${msgId}-text-${lastIndex}`
        });
      }

      parts.push({
        type: 'code',
        language: match[1] || 'plaintext',
        code: match[2].trim(),
        id: `${msgId}-code-${blockCount++}`
      });

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      parts.push({
        type: 'text',
        content: content.substring(lastIndex),
        id: `${msgId}-text-${lastIndex}`
      });
    }

    if (parts.length === 0) {
      parts.push({ type: 'text', content, id: `${msgId}-plain` });
    }

    return (
      <div className="space-y-4">
        {parts.map((part) => {
          if (part.type === 'code') {
            const isCodeCopied = copiedCodeIndex === part.id;
            return (
              <div key={part.id} className="rounded-xl border border-zinc-800 bg-black overflow-hidden my-3">
                <div className="flex items-center justify-between px-3.5 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[11px] font-mono text-zinc-400">
                  <span className="uppercase text-zinc-400 font-semibold">{part.language}</span>
                  <button
                    onClick={() => handleCopyCode(part.code, part.id)}
                    className="flex items-center gap-1.5 px-2 py-0.5 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white transition-colors"
                  >
                    {isCodeCopied ? (
                      <>
                        <Check size={12} className="text-white" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} />
                        <span>Salin Kode</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-4 overflow-x-auto text-xs font-mono text-zinc-200 leading-relaxed custom-scrollbar">
                  <code>{part.code}</code>
                </pre>
              </div>
            );
          }

          // Format inline markdown links ([label](url)), bare URLs, bold (**text**), and inline code (`code`) safely
          const renderLinkifiedSegment = (segment: string, keyPrefix: string) => {
            const linkTokens = segment.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()[\]"']+)/g);
            return linkTokens.map((subTok, sIdx) => {
              const mdMatch = subTok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
              if (mdMatch) {
                const cleanUrl = mdMatch[2].replace(/[),.;:!?\]}>'"]+$/, '');
                return (
                  <a
                    key={`${keyPrefix}-${sIdx}`}
                    href={cleanUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sky-400 hover:text-sky-300 underline decoration-sky-400/50 underline-offset-2 inline-flex items-center gap-1 transition-colors break-words"
                  >
                    <span>{mdMatch[1]}</span>
                    <ExternalLink size={11} className="inline shrink-0 opacity-80" />
                  </a>
                );
              }
              if (/^https?:\/\//i.test(subTok)) {
                const cleanUrl = subTok.replace(/[),.;:!?\]}>'"]+$/, '');
                const trailing = subTok.slice(cleanUrl.length);
                return (
                  <React.Fragment key={`${keyPrefix}-${sIdx}`}>
                    <a
                      href={cleanUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-400 hover:text-sky-300 underline decoration-sky-400/50 underline-offset-2 inline-flex items-center gap-1 transition-colors break-all"
                    >
                      <span>{cleanUrl}</span>
                      <ExternalLink size={11} className="inline shrink-0 opacity-80" />
                    </a>
                    {trailing}
                  </React.Fragment>
                );
              }
              return <React.Fragment key={`${keyPrefix}-${sIdx}`}>{subTok}</React.Fragment>;
            });
          };

          const renderInlineText = (text: string) => {
            const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
            return tokens.map((tok, tIdx) => {
              if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
                return (
                  <strong key={tIdx} className="font-semibold text-white">
                    {renderLinkifiedSegment(tok.slice(2, -2), `b-${tIdx}`)}
                  </strong>
                );
              }
              if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
                return (
                  <code key={tIdx} className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-100 font-mono text-xs">
                    {tok.slice(1, -1)}
                  </code>
                );
              }
              return <React.Fragment key={tIdx}>{renderLinkifiedSegment(tok, `t-${tIdx}`)}</React.Fragment>;
            });
          };

          // Format paragraphs, bullet lists, and bold headings
          const paragraphs = part.content.split('\n\n');
          return (
            <div key={part.id} className="space-y-3">
              {paragraphs.map((para, pIdx) => {
                const trimmed = para.trim();
                if (!trimmed) return null;

                // Bullet lists
                if (trimmed.includes('\n- ') || trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
                  const items = trimmed.split('\n').filter(line => line.trim());
                  return (
                    <ul key={pIdx} className="space-y-1.5 my-2">
                      {items.map((item, iIdx) => {
                        const cleanItem = item.replace(/^[-•*]\s+/, '');
                        return (
                          <li key={iIdx} className="flex items-start gap-2.5 text-zinc-300 text-sm leading-relaxed">
                            <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0 mt-2"></span>
                            <span>{renderInlineText(cleanItem)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  );
                }

                // Numbered lists
                if (/^\d+[\.\)]\s/.test(trimmed)) {
                  const items = trimmed.split('\n').filter(line => line.trim());
                  return (
                    <ol key={pIdx} className="space-y-1.5 my-2">
                      {items.map((item, iIdx) => (
                        <li key={iIdx} className="flex items-start gap-2.5 text-zinc-300 text-sm leading-relaxed">
                          <span className="font-mono text-xs font-semibold text-zinc-400 shrink-0 mt-0.5 tabular-nums">
                            {iIdx + 1}.
                          </span>
                          <span>{renderInlineText(item.replace(/^\d+[\.\)]\s+/, ''))}</span>
                        </li>
                      ))}
                    </ol>
                  );
                }

                // Check for heading-like text (e.g. ### or ## or ends with :)
                if (/^#{1,4}\s+/.test(trimmed) || (trimmed.endsWith(':') && trimmed.length < 80)) {
                  return (
                    <h4 key={pIdx} className="text-white font-semibold text-sm tracking-tight pt-1">
                      {renderInlineText(trimmed.replace(/^#{1,4}\s+/, ''))}
                    </h4>
                  );
                }

                return (
                  <p key={pIdx} className="text-zinc-300 text-sm leading-relaxed whitespace-pre-line">
                    {renderInlineText(trimmed)}
                  </p>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  };

  // Welcome Screen when no messages
  if (messages.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-6 md:p-12 animate-in fade-in duration-500 max-w-4xl mx-auto w-full my-auto">
        {/* Large Brand Logo Header - Non-AI Aesthetic */}
        <div className="text-center mb-10 flex flex-col items-center">
          <div className="mb-6 p-1.5 rounded-2xl bg-zinc-900 border border-zinc-800 shadow-xl">
            <BrandLogo size="lg" showText={false} />
          </div>

          <h1 className="text-3xl md:text-5xl font-extrabold text-white tracking-tight font-sans">
            GEMINI <span className="font-light text-zinc-400">ULTRA</span>
          </h1>

          <p className="text-zinc-400 text-sm md:text-base max-w-xl mx-auto mt-3 leading-relaxed">
            Ruang kerja kecerdasan multi-provider dengan penalaran logis, pencarian web, dan ekspor dokumen Word profesional.
          </p>
        </div>

        {/* Multi-Provider & Custom API Configuration Banner */}
        {!hasApiKey ? (
          <div className="w-full mb-8 p-4 rounded-2xl bg-zinc-900/90 border border-zinc-700/90 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white text-black flex items-center justify-center font-bold shrink-0 shadow-sm">
                <Key size={18} />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-white">
                  Atur Provider & Custom API ({activeProviderName})
                </h4>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  Mendukung OpenRouter, Sumopod, NaraRouter, Maia Router, Google Gemini, dan Custom Proxy dengan Base URL, Model AI Chat, dan API Key Anda sendiri.
                </p>
              </div>
            </div>

            <button
              onClick={onOpenApiKeyModal}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold shrink-0 transition-all shadow-sm active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Key size={14} />
              <span>Buka Settings API</span>
            </button>
          </div>
        ) : (
          <div className="w-full mb-6 py-2.5 px-4 rounded-xl bg-zinc-900/50 border border-zinc-800/80 flex items-center justify-between gap-3 text-xs text-zinc-400">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="text-emerald-400 font-medium shrink-0">Aktif</span>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-200 font-medium truncate">{activeProviderName}</span>
              <span className="text-zinc-600">·</span>
              <span className="font-mono text-zinc-300 truncate">{activeModelName}</span>
              {apiKeySource === 'env' && (
                <>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-400 shrink-0">Env</span>
                </>
              )}
            </div>
            <button
              onClick={onOpenApiKeyModal}
              className="text-zinc-300 hover:text-white underline decoration-dotted transition-colors whitespace-nowrap shrink-0"
            >
              Ganti Provider / Model
            </button>
          </div>
        )}

        {/* Feature Grid in Monochrome */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full mb-10">
          <div className="bg-zinc-900/50 border border-zinc-800/80 p-5 rounded-2xl hover:border-zinc-700 transition-all group">
            <div className="w-10 h-10 bg-zinc-800 border border-zinc-700/80 rounded-xl flex items-center justify-center mb-3 text-white">
              <Brain size={18} />
            </div>
            <h3 className="text-white font-semibold text-sm mb-1.5">Penalaran Berpikir</h3>
            <p className="text-zinc-400 text-xs leading-relaxed">
              Analisis multi-tahap untuk logika kompleks, kode pemrograman, dan problem solving mendalam.
            </p>
          </div>

          <div className="bg-zinc-900/50 border border-zinc-800/80 p-5 rounded-2xl hover:border-zinc-700 transition-all group">
            <div className="w-10 h-10 bg-zinc-800 border border-zinc-700/80 rounded-xl flex items-center justify-center mb-3 text-white">
              <Search size={18} />
            </div>
            <h3 className="text-white font-semibold text-sm mb-1.5">Pencarian Web Google</h3>
            <p className="text-zinc-400 text-xs leading-relaxed">
              Data terverifikasi real-time dengan tautan sumber referensi URL yang siap disalin dan diunduh.
            </p>
          </div>

          <div className="bg-zinc-900/50 border border-zinc-800/80 p-5 rounded-2xl hover:border-zinc-700 transition-all group">
            <div className="w-10 h-10 bg-zinc-800 border border-zinc-700/80 rounded-xl flex items-center justify-center mb-3 text-white">
              <FileText size={18} />
            </div>
            <h3 className="text-white font-semibold text-sm mb-1.5">Ekspor Dokumen .DOCX</h3>
            <p className="text-zinc-400 text-xs leading-relaxed">
              Konversi instan satu klik hasil jawaban beserta referensi menjadi file Microsoft Word rapi.
            </p>
          </div>
        </div>

        {/* Quick Prompts */}
        <div className="w-full">
          <div className="flex items-center justify-between mb-3 px-1">
            <h4 className="text-[11px] font-mono font-medium text-zinc-400 uppercase tracking-wider">
              Mulai Diskusi Cepat
            </h4>
            <span className="text-[10px] font-mono text-zinc-400">Pilih Prompt</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { text: "Berita terbaru perkembangan teknologi AI minggu ini", mode: "search" as ChatMode, icon: <Globe size={14}/> },
              { text: "Analisis komprehensif tren ekonomi global kuartal ini", mode: "research" as ChatMode, icon: <Microscope size={14}/> },
              { text: "Jelaskan prinsip arsitektur sistem berbasis event-driven", mode: "thinking" as ChatMode, icon: <Brain size={14}/> },
              { text: "Buat ringkasan konsep machine learning untuk pemula", mode: "study" as ChatMode, icon: <BookOpen size={14}/> },
            ].map((action, i) => (
              <button
                key={i}
                onClick={() => onQuickAction(action.text, action.mode)}
                className="flex items-center justify-between p-3.5 bg-zinc-900/40 border border-zinc-800/80 rounded-xl hover:bg-zinc-900 hover:border-zinc-600 text-left transition-all group"
              >
                <div className="flex items-center gap-3 min-w-0 pr-2">
                  <span className="p-1.5 rounded-lg bg-zinc-800 text-zinc-300 group-hover:text-white shrink-0">
                    {action.icon}
                  </span>
                  <span className="text-zinc-300 text-xs font-medium group-hover:text-white truncate">
                    {action.text}
                  </span>
                </div>
                <ArrowRight size={14} className="text-zinc-400 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col space-y-8 p-4 md:p-8 max-w-4xl mx-auto w-full pb-36">
      {messages.map((msg, index) => {
        const isUser = msg.role === 'user';

        const isErrorMsg =
          !isUser &&
          Boolean(
            msg.isError ||
              /Batas kuota \/ rate limit tercapai \(429\)|You exceeded your current quota|API_KEY_INVALID|Kunci API .* tidak valid|Server backend Gemini tidak dapat dijangkau|Batas kuota \/ rate limit Google Gemini tercapai/i.test(
                msg.content
              )
          );

        // Derive fallback reference website links from message text if mode is 'search' and groundingUrls wasn't populated
        const referenceLinks: { uri: string; title: string }[] = (() => {
          if (isUser || isErrorMsg) return [];
          const sanitizeLinks = (links: { uri: string; title: string }[]) =>
            links.filter((l) => {
              try {
                const u = new URL(l.uri);
                if (
                  u.hostname === 'aistudio.google.com' &&
                  (u.pathname.includes('rate-limit') || u.pathname.includes('docs/rate-limits'))
                ) {
                  return false;
                }
                return true;
              } catch {
                return false;
              }
            });
          if (msg.groundingUrls && msg.groundingUrls.length > 0) {
            return sanitizeLinks(msg.groundingUrls);
          }
          const searchDisabled = Boolean(
            msg.searchNotice && msg.searchNotice.includes('tanpa pencarian web langsung')
          );
          if (msg.mode !== 'search' || searchDisabled) return [];
          const found: { uri: string; title: string }[] = [];
          const seen = new Set<string>();
          const push = (rawUri: string, title?: string) => {
            const clean = rawUri.trim().replace(/[),.;:!?\]}>'"]+$/, '');
            try {
              const u = new URL(clean);
              if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
              if (u.hostname === 'example.com' || u.hostname.endsWith('.example.com')) return;
              if (
                u.hostname === 'aistudio.google.com' &&
                (u.pathname.includes('rate-limit') || u.pathname.includes('docs/rate-limits'))
              ) {
                return;
              }
              const finalUri = u.toString();
              if (seen.has(finalUri)) return;
              seen.add(finalUri);
              found.push({
                uri: finalUri,
                title: (title || '').trim() || u.hostname.replace(/^www\./, ''),
              });
            } catch {
              // ignore invalid URL
            }
          };
          const mdRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
          let m: RegExpExecArray | null;
          while ((m = mdRegex.exec(msg.content)) !== null) push(m[2], m[1]);
          const bareRegex = /(https?:\/\/[^\s<>()[\]"']+)/g;
          while ((m = bareRegex.exec(msg.content)) !== null) push(m[1]);
          return found;
        })();

        const msgWithRefs: Message =
          referenceLinks.length > 0 && (!msg.groundingUrls || msg.groundingUrls.length === 0)
            ? { ...msg, groundingUrls: referenceLinks }
            : msg;

        return (
          <div 
            key={msg.id} 
            className={`flex gap-3 md:gap-4 ${isUser ? 'flex-row-reverse' : 'flex-row'} animate-in slide-in-from-bottom-2 duration-200`}
          >
            {/* Avatar */}
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border select-none ${
              isUser 
                ? 'bg-white text-black border-zinc-200 shadow-sm' 
                : 'bg-black text-white border-zinc-800'
            }`}>
              {isUser ? (
                <User size={18} strokeWidth={2} />
              ) : (
                <div className="w-5 h-5 flex items-center justify-center">
                  <svg viewBox="0 0 36 36" fill="none" className="w-full h-full">
                    <path d="M18 3L30 10V11L18 17L6 11V10L18 3Z" fill="#FFFFFF" />
                    <path d="M18 17L30 11V25L18 32V17Z" fill="#A1A1AA" />
                    <path d="M6 11L18 17V32L6 25V11Z" fill="#52525B" />
                  </svg>
                </div>
              )}
            </div>
            
            {/* Bubble & Actions */}
            <div className={`flex flex-col gap-2 max-w-[88%] ${isUser ? 'items-end' : 'items-start'} min-w-0`}>
              {/* AI Header Strip */}
              {!isUser && (
                <div className="flex items-center justify-between w-full mb-0.5 px-1 gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-[11px] text-zinc-400">
                    <ModeBadge mode={msg.mode} />
                    <span className="font-mono text-[10px] tabular-nums shrink-0">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {msg.providerId && (
                      <span className="hidden sm:inline font-mono text-[10px] text-zinc-500 truncate">
                        · {PROVIDERS[msg.providerId]?.shortName || msg.providerId}{msg.modelUsed ? ` · ${msg.modelUsed}` : ''}
                      </span>
                    )}
                  </div>

                  {/* Header Action Tools */}
                  <div className="flex items-center gap-1.5">
                    {/* Copy Text Button */}
                    <button
                      onClick={() => handleCopyText(msgWithRefs, false)}
                      title="Salin isi teks jawaban"
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-zinc-300 hover:text-white text-xs transition-all active:scale-95"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check size={12} className="text-white" />
                          <span className="text-[10px] font-mono text-white">Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span className="text-[10px] font-mono hidden sm:inline">Salin</span>
                        </>
                      )}
                    </button>

                    {/* Copy with references button */}
                    {referenceLinks.length > 0 && (
                      <button
                        onClick={() => handleCopyText(msgWithRefs, true)}
                        title="Salin teks lengkap beserta URL referensi"
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-zinc-700 text-zinc-300 hover:text-white text-xs transition-all active:scale-95"
                      >
                        {copiedWithRefsId === msg.id ? (
                          <>
                            <Check size={12} className="text-white" />
                            <span className="text-[10px] font-mono text-white">+ Ref Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Link2 size={12} />
                            <span className="text-[10px] font-mono hidden sm:inline">+ Referensi</span>
                          </>
                        )}
                      </button>
                    )}

                    {/* Export to Word .docx Button */}
                    {!isErrorMsg && (
                      <button
                        onClick={() => handleExportDocx(msgWithRefs, index)}
                        disabled={exportingId === msg.id}
                        title="Unduh jawaban dan referensi ke file Word .docx"
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 hover:border-zinc-600 text-white text-xs font-medium transition-all active:scale-95 disabled:opacity-50"
                      >
                        {exportingId === msg.id ? (
                          <>
                            <div className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin"></div>
                            <span className="text-[10px] font-mono">Membuat...</span>
                          </>
                        ) : (
                          <>
                            <FileText size={12} />
                            <span className="text-[10px] font-mono font-semibold">.DOCX</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}
              
              {/* Message Content Container */}
              <div className={`p-4 md:p-5 rounded-2xl shadow-sm overflow-hidden ${
                isUser 
                  ? 'bg-white text-black rounded-tr-sm font-medium text-[14px] leading-relaxed border border-white' 
                  : isErrorMsg
                    ? 'bg-red-950/25 text-red-100 border border-red-900/60 rounded-tl-sm w-full'
                    : 'bg-zinc-900/90 text-zinc-200 border border-zinc-800/90 rounded-tl-sm w-full'
              }`}>
                {isUser ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <>
                    {msg.searchNotice && !isErrorMsg && (
                      <div className="mb-3 px-3 py-2 rounded-xl bg-amber-950/30 border border-amber-800/50 text-amber-200 text-xs flex items-start gap-2">
                        <AlertCircle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                        <span>{msg.searchNotice}</span>
                      </div>
                    )}

                    {isErrorMsg ? (
                      <div className="flex items-start gap-2.5 text-sm leading-relaxed">
                        <AlertCircle size={17} className="text-red-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-mono uppercase tracking-wider text-red-300 font-semibold">
                            Gagal Memproses Permintaan
                          </p>
                          <p className="text-red-100/90 whitespace-pre-wrap break-words">{msg.content}</p>
                        </div>
                      </div>
                    ) : (
                      renderFormattedContent(msg.content, msg.id)
                    )}

                    {(isErrorMsg ||
                      msg.content.includes("Kunci API") ||
                      msg.content.includes("API key") ||
                      msg.content.includes("API Key") ||
                      msg.content.includes("Base URL") ||
                      msg.content.includes("Pengaturan API") ||
                      msg.content.includes("(401)") ||
                      msg.content.includes("(403)") ||
                      msg.content.includes("(404)") ||
                      msg.content.includes("(429)")) &&
                      onOpenApiKeyModal && (
                      <div className="mt-3.5 pt-3 border-t border-zinc-800/80 flex items-center justify-between gap-3">
                        <span className="text-[11px] text-zinc-400">
                          {isErrorMsg
                            ? 'Ganti model, periksa API Key, atau pilih provider lain?'
                            : 'Perlu menyesuaikan Base URL, Model AI, atau API Key?'}
                        </span>
                        <button
                          type="button"
                          onClick={onOpenApiKeyModal}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold transition-all shadow-sm active:scale-95 shrink-0 whitespace-nowrap"
                        >
                          <Key size={13} strokeWidth={2.5} />
                          <span>Buka Settings API</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Verified Web Grounding / Website Reference Links */}
              {!isUser && referenceLinks.length > 0 && (
                <div className="w-full mt-2 animate-in fade-in duration-300">
                  <div className="flex items-center justify-between gap-2 mb-2 px-1 border-b border-zinc-800/80 pb-1.5">
                    <div className="flex items-center gap-1.5">
                      <Globe size={13} className="text-sky-400" />
                      <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-zinc-200">
                        Link Website Referensi ({referenceLinks.length})
                      </span>
                    </div>
                    <div className="px-2 py-0.5 bg-zinc-900 rounded border border-zinc-800 text-[9px] font-mono text-zinc-400">
                      {msg.providerId === 'google_gemini' ? 'GOOGLE SEARCH' : 'PENCARIAN WEB'}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {referenceLinks.map((link, idx) => {
                      let hostname = '';
                      let displayUrl = link.uri;
                      try {
                        const parsedUrl = new URL(link.uri);
                        hostname = parsedUrl.hostname.replace(/^www\./, '');
                        if (parsedUrl.hostname.includes('vertexaisearch.cloud.google.com')) {
                          displayUrl = hostname;
                        } else {
                          const cleanPath = parsedUrl.pathname === '/' ? '' : parsedUrl.pathname;
                          displayUrl = `${hostname}${cleanPath}`;
                        }
                      } catch {
                        hostname = 'web';
                      }

                      return (
                        <a
                          key={idx}
                          href={link.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={link.uri}
                          className="flex items-start gap-2.5 p-3 bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800 hover:border-sky-500/40 rounded-xl transition-all group relative overflow-hidden"
                        >
                          <div className="w-7 h-7 rounded-lg bg-zinc-800 flex items-center justify-center shrink-0 group-hover:bg-sky-500/15 text-zinc-400 group-hover:text-sky-400 transition-colors">
                            <Globe size={14} />
                          </div>

                          <div className="flex flex-col min-w-0 pr-5">
                            <span className="text-xs font-medium text-zinc-200 truncate group-hover:text-white">
                              {link.title || hostname}
                            </span>
                            <span className="text-[10px] font-mono text-sky-400/90 group-hover:text-sky-300 truncate mt-0.5">
                              {displayUrl}
                            </span>
                          </div>

                          <ExternalLink size={12} className="absolute top-2.5 right-2.5 text-zinc-500 group-hover:text-sky-400 transition-colors" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Bottom Quick Docx Export Hint for AI Message */}
              {!isUser && !isErrorMsg && (
                <div className="flex items-center gap-3 pt-0.5 px-1 text-zinc-400 text-xs">
                  <button
                    onClick={() => handleExportDocx(msgWithRefs, index)}
                    className="text-[11px] font-mono text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 transition-colors"
                  >
                    <Download size={11} /> Unduh Format Dokumen (.docx)
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })}
      
      {/* Sleek Monochrome Loading State */}
      {isLoading && (
        <div className="flex gap-3 md:gap-4 justify-start animate-in fade-in duration-300">
          <div className="w-9 h-9 rounded-xl bg-black border border-zinc-800 flex items-center justify-center shrink-0">
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
          </div>

          <div className="flex flex-col gap-2 w-full max-w-sm">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                {activeMode === 'search' ? 'Mencari data Google & menyusun sitasi...' : 'Memproses sintesis jawaban...'}
              </span>
            </div>

            <div className="bg-zinc-900 border border-zinc-800 p-4 rounded-2xl rounded-tl-sm">
              <div className="flex items-center gap-3">
                <div className="flex gap-1.5">
                  <div className="w-2 h-2 bg-white rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                  <div className="w-2 h-2 bg-zinc-400 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                  <div className="w-2 h-2 bg-zinc-600 rounded-full animate-bounce"></div>
                </div>
                <span className="text-xs font-mono text-zinc-400">Engine active...</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
