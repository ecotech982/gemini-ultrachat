import React, { useState, useEffect } from 'react';
import { 
  Key, Eye, EyeOff, Check, X, ShieldCheck, 
  ExternalLink, AlertCircle, RefreshCw, Trash2, Sparkles, CheckCircle2 
} from 'lucide-react';
import { 
  getLocalApiKey, 
  setLocalApiKey, 
  removeLocalApiKey, 
  getApiKeySource, 
  getEnvApiKey, 
  maskApiKey, 
  testApiKey 
} from '../services/apiKeyStorage';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeySaved?: (key: string) => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ isOpen, onClose, onKeySaved }) => {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; model?: string } | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [currentLocalKey, setCurrentLocalKey] = useState<string | null>(null);
  const [source, setSource] = useState<'local' | 'env' | 'none'>('none');

  useEffect(() => {
    if (isOpen) {
      const localKey = getLocalApiKey();
      setCurrentLocalKey(localKey);
      setApiKeyInput(localKey || '');
      setSource(getApiKeySource());
      setTestResult(null);
      setSaveSuccess(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setTestResult({
        success: false,
        message: 'Kunci API tidak boleh kosong. Masukkan kunci Anda atau klik Hapus.'
      });
      return;
    }

    setLocalApiKey(trimmed);
    setCurrentLocalKey(trimmed);
    setSource('local');
    setSaveSuccess(true);
    setTestResult(null);
    if (onKeySaved) onKeySaved(trimmed);

    setTimeout(() => {
      setSaveSuccess(false);
      onClose();
    }, 1200);
  };

  const handleRemove = () => {
    removeLocalApiKey();
    setCurrentLocalKey(null);
    setApiKeyInput('');
    setSource(getApiKeySource());
    setTestResult({
      success: true,
      message: 'Kunci API lokal berhasil dihapus dari browser.'
    });
  };

  const handleTest = async () => {
    const keyToTest = apiKeyInput.trim() || currentLocalKey || '';
    if (!keyToTest) {
      setTestResult({
        success: false,
        message: 'Masukkan kunci API terlebih dahulu untuk mengujinya.'
      });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const res = await testApiKey(keyToTest);
      setTestResult(res);
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err?.message || 'Gagal terhubung dengan server Google Gemini.'
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setApiKeyInput(text.trim());
      }
    } catch (e) {
      console.warn('Clipboard read failed:', e);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div 
        className="w-full max-w-lg bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-zinc-100 animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-zinc-800/80 flex items-center justify-between bg-zinc-900/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white text-black flex items-center justify-center font-bold shadow-sm shrink-0">
              <Key size={18} />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white tracking-tight">
                Pengaturan Kunci API Gemini Lokal
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Gunakan API key Google Gemini Anda langsung di browser
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            title="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Current Status Pill */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 text-xs">
            <div className="flex items-center gap-2.5">
              <div className={`w-2.5 h-2.5 rounded-full ${
                source === 'local' 
                  ? 'bg-emerald-400 animate-pulse' 
                  : source === 'env' 
                    ? 'bg-amber-400' 
                    : 'bg-zinc-500'
              }`} />
              <div>
                <div className="font-medium text-zinc-200">
                  {source === 'local' && 'Kunci Lokal Aktif (localStorage)'}
                  {source === 'env' && 'Menggunakan Kunci Server Environment'}
                  {source === 'none' && 'Kunci API Belum Dikonfigurasi'}
                </div>
                <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                  {currentLocalKey ? maskApiKey(currentLocalKey) : 'Tidak ada kunci lokal tersimpan'}
                </div>
              </div>
            </div>

            {currentLocalKey && (
              <button
                type="button"
                onClick={handleRemove}
                title="Hapus Kunci Lokal"
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 border border-red-900/50 rounded-lg transition-colors"
              >
                <Trash2 size={12} />
                <span>Hapus</span>
              </button>
            )}
          </div>

          {/* API Key Input Field */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300 tracking-wide uppercase font-mono">
                Google Gemini API Key
              </label>
              <button
                type="button"
                onClick={handlePaste}
                className="text-[11px] text-zinc-400 hover:text-white underline decoration-dotted transition-colors"
              >
                Tempel dari Clipboard
              </button>
            </div>

            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  setTestResult(null);
                }}
                placeholder="AIzaSy..."
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-3 pr-20 text-sm font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 focus:ring-1 focus:ring-zinc-500 transition-colors"
                autoComplete="off"
                spellCheck={false}
              />

              <div className="absolute right-2 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  title={showKey ? "Sembunyikan karakter" : "Tampilkan karakter"}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
                >
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-zinc-400">
              Format kunci biasanya diawali dengan huruf <span className="font-mono text-zinc-300">AIzaSy...</span>
            </p>
          </div>

          {/* Test Status Banner */}
          {testResult && (
            <div className={`p-3.5 rounded-xl border flex items-start gap-3 text-xs leading-relaxed ${
              testResult.success 
                ? 'bg-emerald-950/40 border-emerald-800/80 text-emerald-200' 
                : 'bg-red-950/40 border-red-800/80 text-red-200'
            }`}>
              {testResult.success ? (
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={16} className="text-red-400 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-medium">{testResult.message}</p>
                {testResult.model && (
                  <p className="font-mono text-[10px] text-emerald-400 mt-1">
                    Model terhubung: {testResult.model}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Success Banner */}
          {saveSuccess && (
            <div className="p-3.5 rounded-xl border bg-emerald-950/40 border-emerald-800/80 text-emerald-200 flex items-center gap-2.5 text-xs font-medium">
              <Check size={16} className="text-emerald-400" />
              <span>Kunci API berhasil disimpan secara lokal di browser Anda!</span>
            </div>
          )}

          {/* Privacy & Security Note */}
          <div className="p-3.5 rounded-xl bg-zinc-900/40 border border-zinc-800/60 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
              <ShieldCheck size={14} className="text-emerald-400" />
              <span>Penyimpanan Lokal & Keamanan Privasi</span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Kunci API disimpan hanya di perangkat Anda (<span className="font-mono text-zinc-300">localStorage</span>). 
              Kunci dikirimkan langsung dari browser ke API Google Gemini tanpa perantara server eksternal pihak ketiga.
            </p>
          </div>

          {/* External Link to get key */}
          <div className="pt-1 flex items-center justify-between text-xs text-zinc-400 border-t border-zinc-900">
            <span>Belum memiliki Kunci API Gemini?</span>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-white hover:underline font-medium hover:text-zinc-200 transition-colors"
            >
              <span>Dapatkan di Google AI Studio</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-zinc-800/80 bg-zinc-900/50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleTest}
            disabled={isTesting || (!apiKeyInput.trim() && !currentLocalKey)}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed border border-zinc-700/80 text-xs font-medium text-zinc-200 transition-all shadow-sm"
          >
            {isTesting ? (
              <>
                <RefreshCw size={13} className="animate-spin text-zinc-400" />
                <span>Memeriksa Kunci...</span>
              </>
            ) : (
              <>
                <Sparkles size={13} />
                <span>Uji Kunci API</span>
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
              disabled={!apiKeyInput.trim()}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 disabled:bg-zinc-800 disabled:text-zinc-500 text-black font-semibold text-xs transition-all shadow-sm active:scale-95 disabled:cursor-not-allowed"
            >
              <Check size={14} strokeWidth={2.5} />
              <span>Simpan Kunci</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
