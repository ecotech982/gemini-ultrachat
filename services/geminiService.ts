
/**
 * Gemini Service using client-side Google Gen AI SDK.
 * 
 * NOTE ON CLIENT-SIDE API KEY:
 * Per user's explicit request ("Gunakan API key google gemini secara local pada website tersebut"),
 * the application uses the Gemini API key stored locally in browser localStorage
 * with fallback to build environment variables if configured.
 */

import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import { ChatMode } from "../types";
import { getEffectiveApiKey } from "./apiKeyStorage";

export class GeminiApiKeyMissingError extends Error {
  constructor(message = "Kunci API Gemini lokal belum diatur.") {
    super(message);
    this.name = "GeminiApiKeyMissingError";
  }
}

export const getGeminiResponse = async (
  prompt: string,
  mode: ChatMode,
  history: { role: 'user' | 'assistant', content: string }[]
): Promise<{ text: string; groundingUrls?: { uri: string; title: string }[] }> => {
  const apiKey = getEffectiveApiKey();

  if (!apiKey) {
    throw new GeminiApiKeyMissingError(
      "Kunci API Google Gemini belum diatur. Silakan masukkan API Key Anda secara lokal melalui menu 'Kunci API' di bagian atas atau sidebar."
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  
  let modelName = 'gemini-3.8-flash';
  let config: any = {};
  
  const baseInstruction = "PENTING: JANGAN gunakan simbol asterisk (*) dalam jawaban. Gunakan struktur paragraf yang rapi dan spasi antar baris. Jika memberikan daftar, gunakan penomoran angka 1, 2, 3.";

  const contents = history.map(h => ({
    role: h.role === 'user' ? 'user' : 'model',
    parts: [{ text: h.content }]
  }));
  
  contents.push({ role: 'user', parts: [{ text: prompt }] });

  switch (mode) {
    case 'thinking':
      modelName = 'gemini-3.1-pro-preview';
      config = {
        thinkingConfig: { thinkingBudget: 32768 },
        systemInstruction: `${baseInstruction} Anda adalah ahli logika. Berikan analisis mendalam dalam paragraf yang koheren.`
      };
      break;
    case 'search':
      modelName = 'gemini-3.8-flash';
      config = {
        tools: [{ googleSearch: {} }],
        systemInstruction: `${baseInstruction} Anda adalah asisten pencari informasi real-time. Gunakan alat Google Search untuk setiap pertanyaan. Temukan fakta terbaru dan pastikan jawaban Anda didasarkan pada sumber web yang valid yang ditemukan.`
      };
      break;
    case 'study':
      modelName = 'gemini-3.1-pro-preview';
      config = {
        systemInstruction: `${baseInstruction} Anda adalah tutor pendidikan. Jelaskan materi dengan bahasa yang mudah dipahami dalam bentuk paragraf instruksional.`
      };
      break;
    case 'research':
      modelName = 'gemini-3.1-pro-preview';
      config = {
        thinkingConfig: { thinkingBudget: 32768 },
        systemInstruction: `${baseInstruction} Anda adalah peneliti senior. Buat laporan riset terstruktur dengan paragraf analisis yang kuat dan informatif.`
      };
      break;
    default:
      modelName = 'gemini-3.8-flash';
      config = {
        systemInstruction: baseInstruction
      };
  }

  try {
    const response: GenerateContentResponse = await ai.models.generateContent({
      model: modelName,
      contents: contents as any,
      config: config
    });

    let text = response.text || "Maaf, terjadi kesalahan saat memproses jawaban.";
    text = text.replace(/\*/g, ''); // Ensure no asterisks
    
    let groundingUrls: { uri: string; title: string }[] | undefined = undefined;
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    
    if (chunks) {
      const seenUris = new Set<string>();
      groundingUrls = chunks
        .filter((c: any) => {
          if (c.web && c.web.uri && !seenUris.has(c.web.uri)) {
            seenUris.add(c.web.uri);
            return true;
          }
          return false;
        })
        .map((c: any) => ({
          uri: c.web.uri,
          title: c.web.title || "Referensi Terkait"
        }));
    }

    return { text, groundingUrls };
  } catch (error: any) {
    console.error("Gemini API Error:", error);

    if (error?.status === 400 || error?.message?.includes('API_KEY_INVALID') || error?.message?.includes('not valid')) {
      throw new Error("Kunci API Gemini lokal Anda tidak valid. Silakan periksa dan perbarui kunci melalui menu 'Kunci API'.");
    } else if (error?.status === 403 || error?.message?.includes('PERMISSION_DENIED')) {
      throw new Error("Akses Gemini API ditolak untuk Kunci API ini. Pastikan proyek Google AI Studio Anda memiliki akses aktif.");
    } else if (error?.status === 429 || error?.message?.includes('RESOURCE_EXHAUSTED')) {
      throw new Error("Batas kuota Gemini API tercapai (Rate Limit). Silakan tunggu beberapa saat atau gunakan Kunci API lain.");
    }

    throw error;
  }
};
