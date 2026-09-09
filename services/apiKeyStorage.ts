/**
 * Service for managing Gemini API keys locally in the browser.
 * 
 * NOTE ON CLIENT-SIDE API KEYS:
 * Per user's explicit request ("Gunakan API key google gemini secara local pada website tersebut"),
 * the Google Gemini API key is stored locally in the browser's localStorage.
 * It is never sent to any intermediary backend server, and only used directly
 * with the official Google Gen AI SDK for client-side API requests.
 */

import { GoogleGenAI } from "@google/genai";

const LOCAL_STORAGE_KEY = 'gemini_local_api_key';
const EVENT_NAME = 'gemini_local_key_changed';

/**
 * Retrieve the user's custom API key stored locally in browser localStorage.
 */
export const getLocalApiKey = (): string | null => {
  try {
    const key = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!key) return null;
    const trimmed = key.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (e) {
    console.error('Failed to read local API key:', e);
    return null;
  }
};

/**
 * Save a new local API key to browser localStorage.
 */
export const setLocalApiKey = (key: string): void => {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(LOCAL_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { key: trimmed } }));
  } catch (e) {
    console.error('Failed to save local API key:', e);
  }
};

/**
 * Remove the stored local API key from browser localStorage.
 */
export const removeLocalApiKey = (): void => {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { key: null } }));
  } catch (e) {
    console.error('Failed to remove local API key:', e);
  }
};

/**
 * Check if the built-in environment API key is available and not a placeholder.
 */
export const getEnvApiKey = (): string | null => {
  const envKey = process.env.API_KEY || process.env.GEMINI_API_KEY;
  if (!envKey || envKey === 'PLACEHOLDER_API_KEY' || envKey.trim().length === 0) {
    return null;
  }
  return envKey.trim();
};

/**
 * Get the effective API key to be used by the application.
 * Prioritizes locally configured user key, falls back to environment key if valid.
 */
export const getEffectiveApiKey = (): string | null => {
  const localKey = getLocalApiKey();
  if (localKey) return localKey;
  return getEnvApiKey();
};

/**
 * Returns which source the current effective API key comes from.
 */
export const getApiKeySource = (): 'local' | 'env' | 'none' => {
  if (getLocalApiKey()) return 'local';
  if (getEnvApiKey()) return 'env';
  return 'none';
};

/**
 * Checks whether any valid API key is currently configured.
 */
export const hasConfiguredApiKey = (): boolean => {
  return getEffectiveApiKey() !== null;
};

/**
 * Mask an API key for safe display in UI (e.g. AIzaSy...9xyz)
 */
export const maskApiKey = (key: string): string => {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  const start = key.slice(0, 6);
  const end = key.slice(-4);
  return `${start}...${end}`;
};

/**
 * Subscribe to changes to the local API key across components.
 */
export const subscribeToApiKeyChanges = (callback: () => void): (() => void) => {
  const handler = () => callback();
  window.addEventListener(EVENT_NAME, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(EVENT_NAME, handler);
    window.removeEventListener('storage', handler);
  };
};

/**
 * Test an API key by making a lightweight test call to the Gemini API.
 */
export const testApiKey = async (
  key: string
): Promise<{ success: boolean; message: string; model?: string }> => {
  const trimmed = key.trim();
  if (!trimmed) {
    return { success: false, message: 'Kunci API tidak boleh kosong.' };
  }

  if (trimmed === 'PLACEHOLDER_API_KEY') {
    return { success: false, message: 'Kunci API masih berupa placeholder. Masukkan kunci asli dari Google AI Studio.' };
  }

  try {
    const ai = new GoogleGenAI({ apiKey: trimmed });
    const modelName = 'gemini-3.8-flash';
    const response = await ai.models.generateContent({
      model: modelName,
      contents: 'Ping test. Balas hanya dengan kata: OK',
      config: {
        maxOutputTokens: 10,
        temperature: 0.1,
      }
    });

    if (response.text) {
      return {
        success: true,
        message: 'Kunci API valid dan aktif! Koneksi ke Google Gemini berhasil.',
        model: modelName
      };
    }

    return {
      success: true,
      message: 'Kunci API berhasil diverifikasi oleh Google Gemini.',
      model: modelName
    };
  } catch (err: any) {
    console.error('API Key validation error:', err);
    let errorMessage = 'Gagal memverifikasi Kunci API.';

    if (err?.status === 400 || err?.message?.includes('API_KEY_INVALID') || err?.message?.includes('not valid')) {
      errorMessage = 'Kunci API tidak valid. Pastikan kunci disalin dengan benar dari Google AI Studio.';
    } else if (err?.status === 403 || err?.message?.includes('PERMISSION_DENIED')) {
      errorMessage = 'Akses ditolak. Pastikan Kunci API memiliki izin untuk menggunakan Gemini API.';
    } else if (err?.status === 429 || err?.message?.includes('RESOURCE_EXHAUSTED')) {
      errorMessage = 'Batas kuota (quota limit) tercapai. Kunci API valid namun kuota permintaan telah habis.';
    } else if (err?.message) {
      errorMessage = `Error: ${err.message}`;
    }

    return { success: false, message: errorMessage };
  }
};
