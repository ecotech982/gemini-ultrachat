import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  AlertCircle,
  RefreshCw,
  Trash2,
  CheckCircle2,
  Link2,
  Cpu,
  Key,
  ListFilter,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import { ProviderConfig, ProviderId } from '../types';
import { PROVIDERS, PROVIDER_ORDER, createDefaultProviderConfig } from '../services/providers';
import {
  getApiSettings,
  setProviderConfig,
  resetProviderConfig,
  testProviderConnection,
  fetchAvailableModels,
  hasServerGeminiKey,
  refreshServerGeminiStatus,
  maskApiKey,
} from '../services/apiKeyStorage';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ isOpen, onClose }) => {
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('google_gemini');
  const [configs, setConfigs] = useState<Record<ProviderId, ProviderConfig>>(() => {
    const s = getApiSettings();
    return s.providers;
  });
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    model?: string;
  } | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [loadedModels, setLoadedModels] = useState<Record<ProviderId, string[]>>({
    google_gemini: [],
    openrouter: [],
    sumopod: [],
    nararouter: [],
    maiarouter: [],
    custom_proxy: [],
  });
  const [modelsMessage, setModelsMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [serverKeyAvailable, setServerKeyAvailable] = useState<boolean>(hasServerGeminiKey());

  useEffect(() => {
    if (isOpen) {
      const settings = getApiSettings();
      setSelectedProvider(settings.activeProvider);
      setConfigs(settings.providers);
      setTestResult(null);
      setSaveSuccess(false);
      setModelsMessage(null);
      setModelSearch('');
      void refreshServerGeminiStatus().then((val) => setServerKeyAvailable(val));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentMeta = PROVIDERS[selectedProvider];
  const currentConfig = configs[selectedProvider] || createDefaultProviderConfig(selectedProvider);
  const providerModels = loadedModels[selectedProvider] || [];
  const filteredModels = modelSearch.trim()
    ? providerModels.filter((m) => m.toLowerCase().includes(modelSearch.trim().toLowerCase()))
    : providerModels;

  const updateField = (field: keyof ProviderConfig, value: string) => {
    setConfigs((prev) => ({
      ...prev,
      [selectedProvider]: {
        ...(prev[selectedProvider] || createDefaultProviderConfig(selectedProvider)),
        [field]: value,
      },
    }));
    setTestResult(null);
    setSaveSuccess(false);
  };

  const handleSelectProvider = (pid: ProviderId) => {
    setSelectedProvider(pid);
    setTestResult(null);
    setSaveSuccess(false);
    setModelsMessage(null);
    setModelSearch('');
  };

  const handlePasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) updateField('apiKey', text.trim());
    } catch {
      // clipboard permission denied
    }
  };

  const handleFetchModels = async () => {
    setIsLoadingModels(true);
    setModelsMessage(null);
    try {
      const res = await fetchAvailableModels(selectedProvider, currentConfig);
      if (res.success && res.models.length > 0) {
        setLoadedModels((prev) => ({ ...prev, [selectedProvider]: res.models }));
        setModelsMessage({ ok: true, text: `${res.models.length} model berhasil dimuat.` });
      } else {
        setModelsMessage({ ok: res.success, text: res.message || 'Tidak ada model yang ditemukan.' });
      }
    } catch (err: any) {
      setModelsMessage({ ok: false, text: err?.message || 'Gagal memuat daftar model.' });
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    setSaveSuccess(false);
    try {
      const res = await testProviderConnection(selectedProvider, currentConfig);
      setTestResult(res);
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || 'Gagal menguji koneksi ke provider AI.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = () => {
    const trimmedBase = currentConfig.baseUrl.trim();
    const trimmedModel = currentConfig.model.trim();
    const trimmedKey = currentConfig.apiKey.trim();

    if (currentMeta.requiresBaseUrl && !trimmedBase) {
      setTestResult({
        success: false,
        message: `Base URL untuk ${currentMeta.name} wajib diisi.`,
      });
      return;
    }

    if (!trimmedModel) {
      setTestResult({
        success: false,
        message: `Nama Model AI Chat untuk ${currentMeta.name} wajib diisi.`,
      });
      return;
    }

    const canUseServerGeminiKey = selectedProvider === 'google_gemini' && serverKeyAvailable;
    if (selectedProvider !== 'custom_proxy' && !trimmedKey && !canUseServerGeminiKey) {
      setTestResult({
        success: false,
        message: `API Key untuk ${currentMeta.name} wajib diisi sebelum menyimpan.`,
      });
      return;
    }

    const finalConfig: ProviderConfig = {
      baseUrl: trimmedBase || currentMeta.defaultBaseUrl,
      model: trimmedModel,
      apiKey: trimmedKey,
    };

    const nextSettings = setProviderConfig(selectedProvider, finalConfig, true);
    setConfigs(nextSettings.providers);
    setSaveSuccess(true);
    setTestResult(null);

    setTimeout(() => {
      setSaveSuccess(false);
      onClose();
    }, 900);
  };

  const handleResetProvider = () => {
    const nextSettings = resetProviderConfig(selectedProvider);
    setConfigs(nextSettings.providers);
    setTestResult({
      success: true,
      message: `Pengaturan ${currentMeta.name} dikembalikan ke nilai default.`,
    });
    setModelsMessage(null);
  };

  const isProviderConfigured = (pid: ProviderId) => {
    const cfg = configs[pid];
    if (!cfg) return false;
    if (pid === 'custom_proxy') return Boolean(cfg.baseUrl.trim() && cfg.model.trim());
    if (pid === 'google_gemini') return Boolean(cfg.apiKey.trim() || serverKeyAvailable);
    return Boolean(cfg.apiKey.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-zinc-800/80 flex items-center justify-between bg-zinc-900/50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white text-black flex items-center justify-center shrink-0 shadow-sm">
              <SlidersHorizontal size={17} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-white tracking-tight truncate">
                Settings API & Provider AI
              </h3>
              <p className="text-[11px] sm:text-xs text-zinc-400 truncate">
                Konfigurasi Base URL, Model AI Chat, dan API Key untuk 6 provider AI
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors shrink-0"
            title="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-5">
          {/* 6 Provider Selector Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                Pilih Provider AI (6)
              </span>
              <span className="text-[11px] text-zinc-400">
                Aktif: <span className="text-white font-medium">{currentMeta.name}</span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PROVIDER_ORDER.map((pid) => {
                const meta = PROVIDERS[pid];
                const isSelected = selectedProvider === pid;
                const configured = isProviderConfigured(pid);

                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => handleSelectProvider(pid)}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl border text-left text-xs font-medium transition-all ${
                      isSelected
                        ? 'bg-white text-black border-white shadow-sm'
                        : 'bg-zinc-900/70 text-zinc-300 border-zinc-800 hover:border-zinc-600 hover:text-white'
                    }`}
                  >
                    <span className="truncate">{meta.shortName}</span>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ml-2 ${
                        configured
                          ? isSelected
                            ? 'bg-emerald-600'
                            : 'bg-emerald-400'
                          : isSelected
                            ? 'bg-zinc-400'
                            : 'bg-zinc-700'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Provider Description & Docs Links */}
          <div className="p-3.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">{currentMeta.name}</span>
                  {selectedProvider === 'google_gemini' && serverKeyAvailable && !currentConfig.apiKey.trim() && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-800/80 text-emerald-300 text-[10px] font-mono">
                      Server Key Aktif
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                  {currentMeta.description}
                </p>
              </div>

              <button
                type="button"
                onClick={handleResetProvider}
                title="Reset konfigurasi provider ini"
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-400 hover:text-white hover:bg-zinc-800 border border-zinc-800 shrink-0 transition-colors"
              >
                <RotateCcw size={11} />
                <span>Reset</span>
              </button>
            </div>

            {currentMeta.docsLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800/80">
                {currentMeta.docsLinks.map((doc) => (
                  <a
                    key={doc.url}
                    href={doc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white transition-colors"
                  >
                    <span>{doc.label}</span>
                    <ExternalLink size={11} />
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Field 1: Base URL */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Link2 size={13} className="text-zinc-400" />
                <span>Base URL</span>
              </label>
              {currentMeta.defaultBaseUrl && (
                <button
                  type="button"
                  onClick={() => updateField('baseUrl', currentMeta.defaultBaseUrl)}
                  className="text-[11px] font-mono text-zinc-400 hover:text-white transition-colors truncate max-w-full"
                >
                  Preset: {currentMeta.defaultBaseUrl}
                </button>
              )}
            </div>

            <input
              type="text"
              inputMode="url"
              value={currentConfig.baseUrl}
              onChange={(e) => updateField('baseUrl', e.target.value)}
              placeholder={currentMeta.baseUrlPlaceholder}
              className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
              autoComplete="off"
              spellCheck={false}
            />
            <p className="text-[11px] text-zinc-400">
              {selectedProvider === 'google_gemini'
                ? 'Semua permintaan diteruskan via proxy server /api/chat (bebas CORS). Biarkan default untuk endpoint resmi Gemini atau masukkan proxy OpenAI-compatible (/v1).'
                : 'Semua permintaan diteruskan via proxy server /api/chat (bebas CORS). Akhiran /chat/completions dan garis miring ganda dibersihkan otomatis.'}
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

            <input
              type="text"
              value={currentConfig.model}
              onChange={(e) => updateField('model', e.target.value)}
              placeholder={currentMeta.modelPlaceholder}
              className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
              autoComplete="off"
              spellCheck={false}
            />

            {modelsMessage && (
              <p className={`text-[11px] ${modelsMessage.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                {modelsMessage.text}
              </p>
            )}

            {/* Loaded Live Models Picker */}
            {providerModels.length > 0 && (
              <div className="p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2">
                {providerModels.length > 8 && (
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Cari nama model..."
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
                  />
                )}
                <div className="max-h-36 overflow-y-auto custom-scrollbar flex flex-wrap gap-1.5">
                  {filteredModels.slice(0, 80).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateField('model', m)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                        currentConfig.model === m
                          ? 'bg-white text-black border-white font-semibold'
                          : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-600 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Suggested Quick Models */}
            <div className="flex flex-wrap gap-1.5">
              {currentMeta.suggestedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updateField('model', m)}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono border transition-colors ${
                    currentConfig.model === m
                      ? 'bg-zinc-200 text-black border-zinc-200 font-semibold'
                      : 'bg-zinc-900/50 text-zinc-400 border-zinc-800/80 hover:border-zinc-600 hover:text-zinc-200'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {/* Field 3: API Key */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Key size={13} className="text-zinc-400" />
                <span>
                  API Key
                  {selectedProvider === 'custom_proxy' && (
                    <span className="text-zinc-500 font-normal ml-1">(opsional)</span>
                  )}
                  {selectedProvider === 'google_gemini' && serverKeyAvailable && (
                    <span className="text-emerald-400 font-normal ml-1">
                      (opsional jika pakai Server Key)
                    </span>
                  )}
                </span>
              </label>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handlePasteKey}
                  className="text-[11px] text-zinc-400 hover:text-white underline decoration-dotted transition-colors"
                >
                  Tempel
                </button>
                {currentConfig.apiKey && (
                  <button
                    type="button"
                    onClick={() => updateField('apiKey', '')}
                    className="inline-flex items-center gap-1 text-[11px] text-red-400 hover:text-red-300 transition-colors"
                  >
                    <Trash2 size={11} />
                    <span>Hapus</span>
                  </button>
                )}
              </div>
            </div>

            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={currentConfig.apiKey}
                onChange={(e) => updateField('apiKey', e.target.value)}
                placeholder={currentMeta.apiKeyPlaceholder}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 pr-11 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 transition-colors"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                title={showKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                className="absolute right-2.5 p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>

            {currentConfig.apiKey.trim() && (
              <p className="text-[11px] font-mono text-zinc-500">
                Tersimpan: {maskApiKey(currentConfig.apiKey.trim())}
              </p>
            )}
          </div>

          {/* Test Connection Result */}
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
                  <p className="font-mono text-[10px] text-emerald-400 mt-1">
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

          {/* Proxy Note */}
          <div className="p-3.5 rounded-xl bg-zinc-900/40 border border-zinc-800/60 flex items-start gap-2.5">
            <ShieldCheck size={15} className="text-emerald-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Konfigurasi Anda disimpan di perangkat (<span className="font-mono text-zinc-300">localStorage</span>).
              Semua pengujian koneksi dan percakapan dikirim lewat proxy backend internal{' '}
              <span className="font-mono text-zinc-300">/api/chat</span> sehingga bebas kendala CORS di browser.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-zinc-800/80 bg-zinc-900/50 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={isTesting}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed border border-zinc-700/80 text-xs font-medium text-zinc-200 transition-all shadow-sm"
          >
            {isTesting ? (
              <>
                <RefreshCw size={13} className="animate-spin text-zinc-400" />
                <span>Menguji Koneksi...</span>
              </>
            ) : (
              <>
                <Sparkles size={13} />
                <span>Uji Koneksi AI</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black font-semibold text-xs transition-all shadow-sm active:scale-95"
            >
              <Check size={14} strokeWidth={2.5} />
              <span>Simpan Pengaturan</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
