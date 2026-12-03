/**
 * Minimal Gemini REST client (Google AI Studio / Generative Language API).
 *
 * The API key is read from the server environment only (`GEMINI_API_KEY`) and
 * never reaches the browser. Everything the AI CFO needs is here: text
 * generation with function calling, SSE streaming, audio transcription and
 * text-to-speech.
 *
 * Docs: https://ai.google.dev/gemini-api/docs
 */

export interface GeminiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  ttsModel: string;
  ttsVoice: string;
  /** Empty → the chat model transcribes audio. */
  transcribeModel: string;
}

export interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  inlineData?: { mimeType: string; data: string };
  /** Opaque signature that must be echoed back with the model turn. */
  thoughtSignature?: string;
  /** Internal reasoning part: never shown to the user. */
  thought?: boolean;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiSchema {
  type: 'object';
  properties: Record<string, { type: string; description?: string; enum?: string[]; items?: Record<string, unknown> }>;
  required?: string[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: GeminiSchema;
}

export interface GeminiRequest {
  contents: GeminiContent[];
  systemInstruction?: { parts: Array<{ text: string }> };
  tools?: Array<{ functionDeclarations: GeminiFunctionDeclaration[] }>;
  toolConfig?: { functionCallingConfig: { mode: 'AUTO' | 'ANY' | 'NONE' } };
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    responseModalities?: string[];
    speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName: string }; voice?: string }; languageCode?: string };
  };
}

export interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiResponse {
  candidates?: Array<{ content?: GeminiContent; finishReason?: string; index?: number }>;
  usageMetadata?: GeminiUsage;
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

export class GeminiError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }
}

const DEFAULT_MODEL = 'gemini-3.8-flash';
const FALLBACK_MODEL = 'gemini-flash-latest';
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-tts';

export function geminiConfig(): GeminiConfig | null {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
    model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
    ttsModel: process.env.GEMINI_TTS_MODEL || DEFAULT_TTS_MODEL,
    ttsVoice: process.env.GEMINI_TTS_VOICE || 'Kore',
    transcribeModel: process.env.GEMINI_TRANSCRIBE_MODEL || '',
  };
}

export function geminiStatus(): { connected: boolean; provider: 'gemini' | 'none'; model: string | null; ttsModel: string | null; voice: string | null } {
  const cfg = geminiConfig();
  return cfg
    ? { connected: true, provider: 'gemini', model: cfg.model, ttsModel: cfg.ttsModel, voice: cfg.ttsVoice }
    : { connected: false, provider: 'none', model: null, ttsModel: null, voice: null };
}

function endpoint(cfg: GeminiConfig, model: string, method: 'generateContent' | 'streamGenerateContent'): string {
  const query = method === 'streamGenerateContent' ? '?alt=sse' : '';
  return `${cfg.baseUrl}/models/${encodeURIComponent(model)}:${method}${query}`;
}

async function request(cfg: GeminiConfig, model: string, method: 'generateContent' | 'streamGenerateContent', body: GeminiRequest, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(endpoint(cfg, model, method), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify(body),
      signal,
      cache: 'no-store',
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new GeminiError(`Gemini serveriga ulanib bo‘lmadi: ${(err as Error).message}`, 502);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let message = text.slice(0, 400);
    try {
      const parsed = JSON.parse(text) as GeminiResponse;
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // keep the raw text
    }
    throw new GeminiError(`Gemini xatosi (${res.status}): ${message}`, res.status);
  }
  return res;
}

function withTimeout(timeoutMs: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Models to try in order: the configured chat model, then the floating alias
 * when it is not found. A caller that names its own model (TTS, transcription)
 * gets no fallback, because the alias is not a speech model.
 */
function modelChain(cfg: GeminiConfig, preferred?: string): string[] {
  const first = preferred || cfg.model;
  if (preferred || first === FALLBACK_MODEL) return [first];
  return [first, FALLBACK_MODEL];
}

export async function generateContent(cfg: GeminiConfig, body: GeminiRequest, opts: { timeoutMs?: number; signal?: AbortSignal; model?: string } = {}): Promise<GeminiResponse> {
  let lastError: unknown;
  for (const model of modelChain(cfg, opts.model)) {
    const t = withTimeout(opts.timeoutMs ?? 45_000, opts.signal);
    try {
      const res = await request(cfg, model, 'generateContent', body, t.signal);
      return (await res.json()) as GeminiResponse;
    } catch (err) {
      lastError = err;
      // a missing model is the only reason to try the next one
      if (!(err instanceof GeminiError && err.status === 404)) throw err;
    } finally {
      t.done();
    }
  }
  throw lastError instanceof Error ? lastError : new GeminiError('Gemini javob bermadi');
}

export interface StreamResult {
  /** Parts of the first candidate, in arrival order. */
  parts: GeminiPart[];
  text: string;
  usage: GeminiUsage;
  finishReason: string | null;
  model: string;
}

/**
 * Streams one turn. Text parts are forwarded to `onText` as they arrive;
 * function calls arrive whole in a single part.
 */
export async function streamGenerateContent(
  cfg: GeminiConfig,
  body: GeminiRequest,
  onText: (delta: string) => void,
  opts: { timeoutMs?: number; signal?: AbortSignal; model?: string } = {},
): Promise<StreamResult> {
  let lastError: unknown;
  for (const model of modelChain(cfg, opts.model)) {
    const t = withTimeout(opts.timeoutMs ?? 90_000, opts.signal);
    try {
      const res = await request(cfg, model, 'streamGenerateContent', body, t.signal);
      if (!res.body) throw new GeminiError('Gemini oqimini ochib bo‘lmadi', 502);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const parts: GeminiPart[] = [];
      let text = '';
      let usage: GeminiUsage = {};
      let finishReason: string | null = null;

      const handle = (chunk: GeminiResponse) => {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        const candidate = chunk.candidates?.[0];
        if (!candidate) return;
        if (candidate.finishReason) finishReason = candidate.finishReason;
        for (const part of candidate.content?.parts ?? []) {
          if (typeof part.text === 'string' && part.text && !part.thought) {
            text += part.text;
            onText(part.text);
          }
          parts.push(part);
        }
      };

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep = buffer.indexOf('\n\n');
        while (sep !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          for (const line of frame.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            handle(JSON.parse(payload) as GeminiResponse);
          }
          sep = buffer.indexOf('\n\n');
        }
      }
      // a last frame without the trailing blank line
      for (const line of buffer.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          handle(JSON.parse(payload) as GeminiResponse);
        } catch {
          // ignore a truncated frame
        }
      }
      return { parts, text, usage, finishReason, model };
    } catch (err) {
      lastError = err;
      if (!(err instanceof GeminiError && err.status === 404)) throw err;
    } finally {
      t.done();
    }
  }
  throw lastError instanceof Error ? lastError : new GeminiError('Gemini javob bermadi');
}

/** Plain text helper for one-shot calls (transcription, classification…). */
export function responseText(res: GeminiResponse): string {
  return (res.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();
}

const AUDIO_MIME: Record<string, string> = {
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/mp4',
  'audio/mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
};

/** Normalises the recorder MIME type; a mislabelled container yields an empty transcript. */
export function normalizeAudioMime(mimeType: string): string | null {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  return AUDIO_MIME[base] ?? null;
}

export async function transcribeAudio(
  cfg: GeminiConfig,
  input: { audioBase64: string; mimeType: string; language?: string },
  opts: { signal?: AbortSignal } = {},
): Promise<string> {
  const mimeType = normalizeAudioMime(input.mimeType);
  if (!mimeType) throw new GeminiError(`Audio formati qo‘llab-quvvatlanmaydi: ${input.mimeType}`, 415);
  const language = input.language || "o'zbek";
  const dedicated = Boolean(cfg.transcribeModel);
  const prompt = dedicated
    ? 'Generate a transcript of the speech.'
    : `Transcribe the speech in this audio verbatim. The speaker uses ${language} (Latin script). Return only the transcript, with no commentary, translation or quotation marks.`;
  const res = await generateContent(
    cfg,
    {
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: input.audioBase64 } }, { text: prompt }] }],
      generationConfig: { temperature: 0 },
    },
    { timeoutMs: 60_000, signal: opts.signal, model: cfg.transcribeModel || undefined },
  );
  return responseText(res);
}

/** Text-to-speech. Returns a complete WAV file (24 kHz, mono) as base64. */
export async function synthesizeSpeech(
  cfg: GeminiConfig,
  input: { text: string; voice?: string },
  opts: { signal?: AbortSignal } = {},
): Promise<{ audioBase64: string; mimeType: string }> {
  const text = input.text.trim().slice(0, 1500);
  if (!text) throw new GeminiError('Ovozlashtirish uchun matn kerak', 400);
  const voice = input.voice || cfg.ttsVoice;
  const res = await generateContent(
    cfg,
    {
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    },
    { timeoutMs: 60_000, signal: opts.signal, model: cfg.ttsModel },
  );
  const part = (res.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data);
  if (!part?.inlineData) throw new GeminiError('Gemini TTS audio qaytarmadi', 502);
  return { audioBase64: part.inlineData.data, mimeType: part.inlineData.mimeType || 'audio/wav' };
}
