import React, { useState, useEffect, useMemo } from 'react';
import {
  Key, Eye, EyeOff, Check, X, ShieldCheck, Globe, Cpu,
  ExternalLink, AlertCircle, RefreshCw, Trash2, CheckCircle2,
  SlidersHorizontal, RotateCcw, ListFilter, Zap
} from 'lucide-react';
import { ApiSettings, ProviderConfig, ProviderId } from '../types';
import { PROVIDERS, PROVIDER_ORDER, createDefaultProviderConfig } from '../services/providers';
import {
  getApiSettings,
  saveApiSettings,
  resetProviderConfig,
  hasServerGeminiKey,
  maskApiKey,
  testProviderConnection,
  fetchAvailableModels,
} from '../services/apiKeyStorage';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeySaved?: (key: string) => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ isOpen, onClose, onKeySaved }) => {
  const [settings, setSettings] = useState<ApiSettings>(() => getApiSettings());
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('google_gemini');
  const [showKey, setShowKey] = useState(false);

  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; model?: string } | null>(null);

  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [showModelDropdown, setShowModelDropdown] = useState(false);

  const [saveSuccess, setSaveSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const loaded = getApiSettings();
      setSettings(loaded);
      setSelectedProvider(loaded.activeProvider);
      setTestResult(null);
      setSaveSuccess(false);
      setFetchedModels([]);
      setModelSearch('');
      setShowModelDropdown(false);
    }
  }, [isOpen]);

  const currentMeta = PROVIDERS[selectedProvider];
  const currentConfig: ProviderConfig = settings.providers[selectedProvider] || createDefaultProviderConfig(selectedProvider);
  const envFallbackAvailable = selectedProvider === 'google_gemini' && hasServerGeminiKey();

  const combinedModelOptions = useMemo(() => {
    const set = new Set<string>([
      ...(fetchedModels || []),
      ...currentMeta.suggestedModels,
    ]);
    const list = Array.from(set).filter(Boolean);
    const q = modelSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((m) => m.toLowerCase().includes(q));
  }, [fetchedModels, currentMeta.suggestedModels, modelSearch]);

  if (!isOpen) return null;

  const updateCurrentField = (field: keyof ProviderConfig, value: string) => {
    setSettings((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [selectedProvider]: {
          ...prev.providers[selectedProvider],
          [field]: value,
        },
      },
    }));
    setTestResult(null);
    setSaveSuccess(false);
  };

  const handleSelectProviderTab = (pid: ProviderId) => {
    setSelectedProvider(pid);
    setTestResult(null);
    setSaveSuccess(false);
    setFetchedModels([]);
    setModelSearch('');
    setShowModelDropdown(false);
  };

  const handleResetDefaults = () => {
    const defaults = createDefaultProviderConfig(selectedProvider);
    setSettings((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [selectedProvider]: {
          ...defaults,
          apiKey: prev.providers[selectedProvider]?.apiKey || '',
        },
      },
    }));
    setTestResult(null);
  };

  const handleClearProvider = () => {
    const next = resetProviderConfig(selectedProvider);
    setSettings(next);
    setTestResult({
      success: true,
      message: `Konfigurasi ${currentMeta.name} berhasil direset.`,
    });
  };

  const handleFetchModels = async () => {
    setIsLoadingModels(true);
    setTestResult(null);
    try {
      const res = await fetchAvailableModels(selectedProvider, currentConfig);
      if (res.success && res.models.length > 0) {
        setFetchedModels(res.models);
        setShowModelDropdown(true);
        setTestResult({
          success: true,
          message: `Berhasil memuat ${res.models.length} model dari ${currentMeta.name}. Pilih salah satu atau ketik manual.`,
        });
      } else {
        setTestResult({
          success: false,
          message: res.message || `Tidak ada daftar model yang dikembalikan oleh ${currentMeta.name}. Anda tetap dapat mengetik nama model secara manual.`,
        });
      }
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || 'Gagal memuat daftar model.',
      });
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testProviderConnection(selectedProvider, currentConfig);
      if (res.success) {
        const trimmedBase = currentConfig.baseUrl.trim() || currentMeta.defaultBaseUrl;
        const trimmedModel = currentConfig.model.trim() || currentMeta.defaultModel;
        const trimmedKey = currentConfig.apiKey.trim();

        const updatedSettings: ApiSettings = {
          activeProvider: selectedProvider,
          providers: {
            ...settings.providers,
            [selectedProvider]: {
              baseUrl: trimmedBase,
              model: trimmedModel,
              apiKey: trimmedKey,
            },
          },
        };

        saveApiSettings(updatedSettings);
        setSettings(updatedSettings);
        if (onKeySaved) onKeySaved(trimmedKey);

        setTestResult({
          ...res,
          message: `Koneksi ke ${currentMeta.name} berhasil! Pengaturan telah disimpan & diaktifkan.`,
        });
      } else {
        setTestResult(res);
      }
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || `Gagal terhubung dengan ${currentMeta.name}.`,
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = () => {
    const trimmedBase = currentConfig.baseUrl.trim() || currentMeta.defaultBaseUrl;
    const trimmedModel = currentConfig.model.trim() || currentMeta.defaultModel;
    const trimmedKey = currentConfig.apiKey.trim();

    if (!trimmedBase) {
      setTestResult({
        success: false,
        message: `Base URL untuk ${currentMeta.name} wajib diisi.`,
      });
      return;
    }

    if (!trimmedModel) {
      setTestResult({
        success: false,
        message: `Model AI Chat untuk ${currentMeta.name} wajib diisi.`,
      });
      return;
    }

    if (selectedProvider !== 'custom_proxy' && !trimmedKey && !envFallbackAvailable) {
      setTestResult({
        success: false,
        message: `API Key untuk ${currentMeta.name} wajib diisi.`,
      });
      return;
    }

    const updatedSettings: ApiSettings = {
      activeProvider: selectedProvider,
      providers: {
        ...settings.providers,
        [selectedProvider]: {
          baseUrl: trimmedBase,
          model: trimmedModel,
          apiKey: trimmedKey,
        },
      },
    };

    saveApiSettings(updatedSettings);
    setSettings(updatedSettings);
    setSaveSuccess(true);
    setTestResult(null);
    if (onKeySaved) onKeySaved(trimmedKey);

    setTimeout(() => {
      setSaveSuccess(false);
      onClose();
    }, 900);
  };

  const handlePasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        updateCurrentField('apiKey', text.trim());
      }
    } catch (e) {
      console.warn('Clipboard read failed:', e);
    }
  };

  const isProviderReady = (pid: ProviderId) => {
    const cfg = settings.providers[pid];
    if (!cfg) return false;
    if (pid === 'custom_proxy') {
      return Boolean(cfg.baseUrl.trim() && cfg.model.trim());
    }
    if (pid === 'google_gemini') {
      return Boolean(cfg.apiKey.trim() || hasServerGeminiKey());
    }
    return Boolean(cfg.baseUrl.trim() && cfg.model.trim() && cfg.apiKey.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white text-black flex items-center justify-center shrink-0">
              <SlidersHorizontal size={17} />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white tracking-tight">
                Pengaturan Provider & Custom API
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Atur Base URL, Model AI Chat, dan API Key untuk 6 provider AI
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            title="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar">
          {/* 6 Provider Selector Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">
                Pilih Provider AI
              </span>
              <span className="text-[11px] font-mono text-zinc-400">
                Aktif saat ini: {PROVIDERS[settings.activeProvider].name}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PROVIDER_ORDER.map((pid) => {
                const meta = PROVIDERS[pid];
                const isSelected = selectedProvider === pid;
                const isActiveInApp = settings.activeProvider === pid;
                const ready = isProviderReady(pid);

                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => handleSelectProviderTab(pid)}
                    className={`flex flex-col items-start justify-between p-3 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'bg-zinc-900 border-white text-white shadow-sm'
                        : 'bg-zinc-900/40 border-zinc-800 text-zinc-300 hover:bg-zinc-900/80 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-2">
                      <span className="text-xs font-semibold truncate">{meta.name}</span>
                      {ready && (
                        <CheckCircle2
                          size={13}
                          className={isSelected ? 'text-emerald-400 shrink-0' : 'text-emerald-500/80 shrink-0'}
                        />
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 truncate w-full">
                      <span>{isActiveInApp ? 'Provider Aktif' : ready ? 'Terkonfigurasi' : 'Belum Diatur'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Provider Overview Strip */}
          <div className="flex items-center justify-between gap-3 py-2.5 px-3.5 rounded-xl bg-zinc-900/60 border border-zinc-800/90 text-xs">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-zinc-200 font-medium">
                <span>{currentMeta.name}</span>
                <span className="text-zinc-600">·</span>
                <span className="text-[11px] font-mono text-zinc-400">
                  {currentConfig.apiKey
                    ? `Key: ${maskApiKey(currentConfig.apiKey)}`
                    : envFallbackAvailable
                      ? 'Menggunakan Kunci Environment'
                      : selectedProvider === 'custom_proxy'
                        ? 'API Key Opsional'
                        : 'Belum ada API Key'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                {currentMeta.description}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleResetDefaults}
                title="Kembalikan Base URL & Model ke preset default"
                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:text-white hover:bg-zinc-800 border border-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw size={12} />
                <span>Default</span>
              </button>
              {(currentConfig.apiKey || selectedProvider === 'custom_proxy') && (
                <button
                  type="button"
                  onClick={handleClearProvider}
                  title="Hapus konfigurasi tersimpan untuk provider ini"
                  className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] text-red-400 hover:text-red-300 hover:bg-red-950/40 border border-red-900/40 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 size={12} />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Field 1: Base URL */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Globe size={13} className="text-zinc-400" />
                <span>Base URL</span>
              </label>
              {currentMeta.defaultBaseUrl && (
                <button
                  type="button"
                  onClick={() => updateCurrentField('baseUrl', currentMeta.defaultBaseUrl)}
                  className="text-[11px] font-mono text-zinc-400 hover:text-white transition-colors"
                >
                  Preset: {currentMeta.defaultBaseUrl}
                </button>
              )}
            </div>

            <input
              type="text"
              inputMode="url"
              value={currentConfig.baseUrl}
              onChange={(e) => updateCurrentField('baseUrl', e.target.value)}
              placeholder={currentMeta.baseUrlPlaceholder}
              className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="text-[11px] text-zinc-400">
              {selectedProvider === 'google_gemini'
                ? 'Biarkan default untuk SDK Google Gemini resmi, atau masukkan endpoint proxy OpenAI-compatible (/v1).'
                : selectedProvider === 'nararouter' || selectedProvider === 'maiarouter'
                  ? `Endpoint kompatibel OpenAI (otomatis melewati server proxy /api/proxy/chat agar bebas blokir CORS browser).`
                  : 'Endpoint kompatibel OpenAI (contoh: https://domain.com/v1). Akhiran /chat/completions otomatis ditangani.'}
            </p>
          </div>

          {/* Field 2: Model AI Chat */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Cpu size={13} className="text-zinc-400" />
                <span>Model AI Chat</span>
              </label>

              <button
                type="button"
                onClick={handleFetchModels}
                disabled={isLoadingModels}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isLoadingModels ? (
                  <>
                    <RefreshCw size={11} className="animate-spin" />
                    <span>Memuat Model...</span>
                  </>
                ) : (
                  <>
                    <ListFilter size={11} />
                    <span>Muat Daftar Model</span>
                  </>
                )}
              </button>
            </div>

            <div className="relative">
              <input
                type="text"
                value={currentConfig.model}
                onChange={(e) => {
                  updateCurrentField('model', e.target.value);
                  setModelSearch('');
                }}
                onFocus={() => {
                  if (fetchedModels.length > 0) setShowModelDropdown(true);
                }}
                placeholder={currentMeta.modelPlaceholder}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
                autoComplete="off"
                spellCheck={false}
              />

              {showModelDropdown && fetchedModels.length > 0 && (
                <div className="mt-1.5 bg-zinc-900 border border-zinc-700 rounded-xl overflow-hidden shadow-xl">
                  <div className="p-2 border-b border-zinc-800 flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Filter nama model..."
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowModelDropdown(false)}
                      className="p-1 text-zinc-400 hover:text-white"
                      title="Tutup daftar model"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto custom-scrollbar divide-y divide-zinc-800/60">
                    {combinedModelOptions.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-zinc-400">Tidak ada model yang cocok.</div>
                    ) : (
                      combinedModelOptions.map((modelId) => (
                        <button
                          key={modelId}
                          type="button"
                          onClick={() => {
                            updateCurrentField('model', modelId);
                            setShowModelDropdown(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-xs font-mono flex items-center justify-between hover:bg-zinc-800 transition-colors ${
                            currentConfig.model === modelId ? 'text-white bg-zinc-800/80' : 'text-zinc-300'
                          }`}
                        >
                          <span className="truncate">{modelId}</span>
                          {currentConfig.model === modelId && <Check size={12} className="text-emerald-400 shrink-0" />}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Suggested Models */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[11px] text-zinc-400 mr-1">Rekomendasi:</span>
              {currentMeta.suggestedModels.map((modelPreset) => {
                const isCurrent = currentConfig.model === modelPreset;
                return (
                  <button
                    key={modelPreset}
                    type="button"
                    onClick={() => updateCurrentField('model', modelPreset)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-colors whitespace-nowrap shrink-0 ${
                      isCurrent
                        ? 'bg-white text-black border-white font-semibold'
                        : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-600 hover:text-white'
                    }`}
                  >
                    {modelPreset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Field 3: API Key */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Key size={13} className="text-zinc-400" />
                <span>
                  API Key {selectedProvider === 'custom_proxy' && <span className="text-zinc-400 font-normal">(opsional jika proxy tanpa auth)</span>}
                </span>
              </label>
              <button
                type="button"
                onClick={handlePasteKey}
                className="text-[11px] text-zinc-400 hover:text-white underline decoration-dotted transition-colors"
              >
                Tempel dari Clipboard
              </button>
            </div>

            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={currentConfig.apiKey}
                onChange={(e) => updateCurrentField('apiKey', e.target.value)}
                placeholder={currentMeta.apiKeyPlaceholder}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 pr-12 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
                autoComplete="off"
                spellCheck={false}
              />

              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                title={showKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                className="absolute right-2 p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {/* Test / Validation Feedback Banner */}
          {testResult && (
            <div
              className={`p-3.5 rounded-xl border flex items-start gap-3 text-xs leading-relaxed ${
                testResult.success
                  ? 'bg-emerald-950/40 border-emerald-800/80 text-emerald-200'
                  : 'bg-red-950/40 border-red-800/80 text-red-200'
              }`}
            >
              {testResult.success ? (
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-medium break-words">{testResult.message}</p>
                {testResult.model && (
                  <p className="font-mono text-[11px] text-emerald-300 mt-1">
                    Model aktif: {testResult.model}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Save Success Banner */}
          {saveSuccess && (
            <div className="p-3.5 rounded-xl border bg-emerald-950/40 border-emerald-800/80 text-emerald-200 flex items-center gap-2.5 text-xs font-medium">
              <Check size={16} className="text-emerald-400" />
              <span>Pengaturan {currentMeta.name} berhasil disimpan dan diaktifkan!</span>
            </div>
          )}

          {/* Security & External Docs Note */}
          <div className="pt-2 border-t border-zinc-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-zinc-400">
            <div className="flex items-center gap-2">
              <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
              <span>Disimpan lokal di browser (localStorage).</span>
            </div>

            {currentMeta.docsUrl && (
              <a
                href={currentMeta.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-zinc-200 hover:text-white hover:underline font-medium transition-colors"
              >
                <span>Dapatkan key di {currentMeta.docsLabel}</span>
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-900/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleTest}
            disabled={isTesting}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed border border-zinc-700 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap shrink-0"
          >
            {isTesting ? (
              <>
                <RefreshCw size={13} className="animate-spin text-zinc-400" />
                <span>Menguji Koneksi...</span>
              </>
            ) : (
              <>
                <Zap size={13} />
                <span>Uji Koneksi AI</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black font-semibold text-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
            >
              <Check size={14} strokeWidth={2.5} />
              <span>Simpan & Aktifkan</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
