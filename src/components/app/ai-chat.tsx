'use client';

/**
 * AI CFO chat: text + voice, streaming answers and the 3D robot.
 *
 * - Answers stream from `POST /api/ai/stream` (server-sent events: `tool`,
 *   `delta`, `done`, `error`). The tool events show which company data the
 *   model is reading while it thinks.
 * - Voice input is recorded with `MediaRecorder` and transcribed by Gemini
 *   (`POST /api/ai/transcribe`); when that is not configured the browser's
 *   built-in speech recognition is used instead.
 * - Spoken answers come from Gemini TTS (`POST /api/ai/tts`) with a
 *   `speechSynthesis` fallback.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, BarChart3, Loader2, Mic, MicOff, Package, Receipt, Send, Sparkles, TrendingUp, Users, Volume2, VolumeX, Wallet, X } from 'lucide-react';
import type { AiAction, AiBlock, AiResponse, EvidenceRecord } from '@/lib/ai/engine';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateUz, money } from '@/lib/format';
import { Badge } from '@/components/ui/primitives';
import { Robot3D, ROBOT_STATE_COLORS, ROBOT_STATE_LABELS, robotMood, type RobotState } from '@/components/robot';
import { RobotPoster } from '@/components/robot/robot-poster';

export interface VoiceState {
  listening: boolean;
  speaking: boolean;
  transcribing: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isVoice?: boolean;
  response?: AiResponse & { model?: string | null; toolCalls?: Array<{ name: string; ok: boolean }> };
  /** Tools that have run for this answer (streamed). */
  tools?: string[];
  streaming?: boolean;
}

/* ───────────── Voice ───────────── */

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getRecognition(): SpeechRecognitionLike | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Audio o‘qilmadi'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

const PREFERRED_MIME = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac'];

export function useSpeech() {
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    const hasMedia = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
    setSupported(hasMedia || getRecognition() !== null);
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioRef.current?.pause();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  const browserListen = useCallback((onText: (text: string) => void): boolean => {
    const rec = getRecognition();
    if (!rec) return false;
    rec.lang = 'uz-UZ';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const text = Array.from(e.results)
        .map((r) => r[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (text) onText(text);
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e?.error && e.error !== 'aborted' && e.error !== 'no-speech') setVoiceError('Ovozni tanib olishda xatolik. Mikrofonga ruxsat berilganini tekshiring.');
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
      return true;
    } catch {
      setListening(false);
      return false;
    }
  }, []);

  /** Starts recording. Calls `onText` with the transcript (empty when nothing was heard). */
  const listen = useCallback(
    (onText: (text: string) => void): boolean => {
      setVoiceError(null);
      const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
      if (!canRecord) return browserListen(onText);

      navigator.mediaDevices
        .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        .then((stream) => {
          const mimeType = PREFERRED_MIME.find((m) => MediaRecorder.isTypeSupported(m));
          const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
          const chunks: BlobPart[] = [];
          recorder.ondataavailable = (e) => {
            if (e.data.size) chunks.push(e.data);
          };
          recorder.onerror = () => {
            setListening(false);
            stream.getTracks().forEach((t) => t.stop());
            setVoiceError('Yozib olishda xatolik yuz berdi.');
          };
          recorder.onstop = async () => {
            setListening(false);
            stream.getTracks().forEach((t) => t.stop());
            const type = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
            const blob = new Blob(chunks, { type });
            if (blob.size < 600) {
              setVoiceError('Ovoz eshitilmadi. Iltimos, qayta urinib ko‘ring.');
              onText('');
              return;
            }
            setTranscribing(true);
            try {
              const audioBase64 = await blobToBase64(blob);
              const res = await api.post<{ text: string }>('/ai/transcribe', { audioBase64, mimeType: type, language: "o'zbek" });
              const text = res.text?.trim() ?? '';
              if (!text) setVoiceError('Ovozni tanib olib bo‘lmadi.');
              onText(text);
            } catch (err) {
              // Gemini is not configured: fall back to the browser recogniser next time.
              if (err instanceof ApiError && err.code === 'AI_NOT_CONFIGURED') {
                setVoiceError('Ovozli kiritish uchun Gemini kaliti kerak. Hozircha savolni yozib yuboring.');
              } else {
                setVoiceError(err instanceof ApiError ? err.message : 'Ovozni tanib olishda xatolik');
              }
              onText('');
            } finally {
              setTranscribing(false);
            }
          };
          streamRef.current = stream;
          recorderRef.current = recorder;
          setListening(true);
          recorder.start(250);
        })
        .catch(() => {
          setListening(false);
          setVoiceError('Mikrofonga ruxsat berilmadi.');
          onText('');
        });
      return true;
    },
    [browserListen],
  );

  const stopListening = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    recorderRef.current = null;
    recRef.current?.stop();
    recRef.current = null;
    setListening(false);
  }, []);

  /** Reads the text with the browser's own voice. Returns false when the browser cannot speak. */
  const browserSpeak = useCallback((text: string): boolean => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    const synth = window.speechSynthesis;
    synth.cancel();
    if (speakTimer.current) clearTimeout(speakTimer.current);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'uz-UZ';
    u.rate = 1.02;
    const voices = synth.getVoices();
    const uz = voices.find((v) => v.lang.toLowerCase().startsWith('uz'));
    const ru = voices.find((v) => v.lang.toLowerCase().startsWith('ru'));
    if (uz) u.voice = uz;
    else if (ru) u.voice = ru;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (speakTimer.current) clearTimeout(speakTimer.current);
      speakTimer.current = null;
      setSpeaking(false);
    };
    // some browsers never fire `end` (no voice installed): the robot must not keep talking forever
    speakTimer.current = setTimeout(finish, 4000 + text.length * 75);
    u.onend = finish;
    u.onerror = finish;
    setSpeaking(true);
    synth.speak(u);
    return true;
  }, []);

  const speak = useCallback(
    async (text: string) => {
      const clean = text.replace(/[*#`_]/g, '').trim().slice(0, 1500);
      if (!clean) return;
      setVoiceError(null);
      audioRef.current?.pause();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      setSpeaking(true);
      try {
        const res = await api.post<{ audioBase64: string; mimeType: string }>('/ai/tts', { text: clean });
        const url = `data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setSpeaking(false);
        audio.onerror = () => {
          setSpeaking(false);
          if (!browserSpeak(clean)) setSpeaking(false);
        };
        await audio.play();
      } catch {
        if (!browserSpeak(clean)) setSpeaking(false);
      }
    },
    [browserSpeak],
  );

  const stopSpeaking = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (speakTimer.current) clearTimeout(speakTimer.current);
    speakTimer.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  return { listening, transcribing, speaking, supported, voiceError, listen, stopListening, speak, stopSpeaking };
}

/* ───────────── Chat state ───────────── */

type StreamEvent =
  | { event: 'tool'; data: { name: string; ok: boolean } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: AiResponse & { conversationId?: string } }
  | { event: 'error'; data: { message: string; code?: string } };

async function readSse(res: Response, onEvent: (e: StreamEvent) => void): Promise<void> {
  if (!res.body) throw new ApiError(res.status, 'NO_STREAM', 'Javob oqimini o‘qib bo‘lmadi');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      try {
        onEvent({ event, data: JSON.parse(data) } as StreamEvent);
      } catch {
        // ignore malformed frame
      }
    }
  }
}

export function useAiChat(periodKey?: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const send = useCallback(
    async (question: string, isVoice = false): Promise<string | null> => {
      const q = question.trim();
      if (!q || loading) return null;
      setError(null);
      const userMsg: ChatMessage = { id: `u${Date.now()}`, role: 'user', content: q, isVoice };
      const answerId = `a${Date.now() + 1}`;
      setMessages((prev) => [...prev, userMsg, { id: answerId, role: 'assistant', content: '', tools: [], streaming: true }]);
      setLoading(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let answer = '';
      try {
        const res = await fetch('/api/ai/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: q, periodKey, conversationId, isVoice }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok || !res.headers.get('content-type')?.includes('text/event-stream')) {
          const text = await res.text();
          let json: { error?: { code?: string; message?: string } } = {};
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            // not JSON
          }
          throw new ApiError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? `So‘rov xatosi (${res.status})`);
        }
        let final: (AiResponse & { conversationId?: string }) | null = null;
        let failure: string | null = null;
        await readSse(res, (e) => {
          if (e.event === 'delta') {
            answer += e.data.text;
            const text = answer;
            setMessages((prev) => prev.map((m) => (m.id === answerId ? { ...m, content: text } : m)));
          } else if (e.event === 'tool') {
            setMessages((prev) => prev.map((m) => (m.id === answerId ? { ...m, tools: [...(m.tools ?? []), e.data.name] } : m)));
          } else if (e.event === 'done') {
            final = e.data;
          } else if (e.event === 'error') {
            failure = e.data.message;
          }
        });
        if (failure && !answer) throw new ApiError(500, 'AI_ERROR', failure);
        if (final) {
          const done = final as AiResponse & { conversationId?: string };
          if (done.conversationId) setConversationId(done.conversationId);
          setMessages((prev) => prev.map((m) => (m.id === answerId ? { ...m, content: done.answer || answer, response: done, streaming: false } : m)));
          return done.answer || answer;
        }
        setMessages((prev) => prev.map((m) => (m.id === answerId ? { ...m, streaming: false } : m)));
        return answer || null;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          setMessages((prev) => prev.map((m) => (m.id === answerId ? { ...m, streaming: false } : m)));
          return answer || null;
        }
        const message = err instanceof ApiError ? err.message : 'AI javobida xatolik';
        setError(message);
        setMessages((prev) => prev.filter((m) => m.id !== answerId));
        return null;
      } finally {
        setLoading(false);
        abortRef.current = null;
      }
    },
    [conversationId, loading, periodKey],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(undefined);
    setError(null);
  }, []);

  const load = useCallback((items: ChatMessage[], id?: string) => {
    setMessages(items);
    setConversationId(id);
    setError(null);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { messages, loading, error, conversationId, send, stop, reset, load };
}

/* ───────────── Rendering ───────────── */

export const BLOCK_TONE: Record<string, 'info' | 'warning' | 'success' | 'brand'> = { FAKT: 'info', TAXMIN: 'warning', TAVSIYA: 'success', Insight: 'brand' };

const TOOL_LABELS: Record<string, string> = {
  get_financial_summary: 'foyda va zarar',
  get_cash_position: 'pul qoldig‘i',
  get_receivables: 'debitorlik',
  get_payables: 'kreditorlik',
  get_top_products: 'eng ko‘p sotilgan mahsulotlar',
  get_top_customers: 'mijozlar',
  get_low_stock: 'ombor qoldig‘i',
  get_expense_breakdown: 'xarajatlar tarkibi',
  get_tax_status: 'soliqlar',
  get_payroll_summary: 'ish haqi',
  get_production_summary: 'ishlab chiqarish',
  get_orders_summary: 'buyurtmalar',
  get_budget_vs_actual: 'byudjet',
  get_cash_forecast: 'pul oqimi prognozi',
  get_business_health: 'moliyaviy holat',
};

export function ActionLink({ action }: { action: AiAction }) {
  const p = action.params ?? {};
  let href = '/dashboard';
  if (action.type === 'report') {
    const qs = new URLSearchParams({ report: String(p.report ?? '') });
    for (const k of ['from', 'to', 'asOf', 'accountId', 'type']) if (p[k]) qs.set(k, String(p[k]));
    href = `/reports?${qs.toString()}`;
  } else if (action.type === 'payment_request') href = '/payments?new=1';
  else if (action.type === 'purchase_request') href = '/orders?type=purchase&new=1';
  else if (action.type === 'reminder') href = '/invoices?type=sales&status=overdue';
  else if (typeof p.link === 'string') href = p.link;
  return (
    <Link href={href} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-xs transition hover:border-brand/40 hover:bg-brand-soft/40">
      <div className="min-w-0">
        <div className="font-medium text-fg">{action.label}</div>
        {action.description && <div className="truncate text-[11px] text-fg-muted">{action.description}</div>}
      </div>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-brand" />
    </Link>
  );
}

export function EvidenceTable({ rows }: { rows: EvidenceRecord[] }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-[11px]">
        <thead className="bg-surface-2 text-fg-subtle">
          <tr>
            <th className="px-2.5 py-1.5 font-semibold">Hujjat</th>
            <th className="px-2.5 py-1.5 font-semibold">Izoh</th>
            <th className="px-2.5 py-1.5 font-semibold">Sana</th>
            <th className="px-2.5 py-1.5 text-right font-semibold">Summa</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="whitespace-nowrap px-2.5 py-1.5 font-medium text-fg">{r.ref}</td>
              <td className="px-2.5 py-1.5 text-fg-muted">{r.description}</td>
              <td className="whitespace-nowrap px-2.5 py-1.5 text-fg-muted">{r.date ? dateUz(r.date) : '—'}</td>
              <td className="tabular whitespace-nowrap px-2.5 py-1.5 text-right font-medium text-fg">{r.amount !== undefined ? money(r.amount) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MessageBubble({ message, onSpeak, speaking }: { message: ChatMessage; onSpeak?: (text: string) => void; speaking?: boolean }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-[13px] text-on-brand shadow-[0_0_24px_-8px_rgb(255_121_0/0.8)]">
          {message.isVoice && <Mic className="mr-1.5 inline h-3 w-3 opacity-80" />}
          {message.content}
        </div>
      </div>
    );
  }
  const res = message.response;
  const tools = message.tools ?? res?.toolCalls?.map((t) => t.name) ?? [];
  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-bold text-brand">AI</span>
      <div className="min-w-0 max-w-[92%] space-y-2.5">
        <div className="rounded-2xl rounded-tl-sm border border-border bg-surface-2/50 px-3.5 py-2.5">
          {tools.length > 0 && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[10px] text-fg-subtle">
              <span>Manba:</span>
              {tools.map((t, i) => (
                <span key={`${t}-${i}`} className="rounded bg-surface-2 px-1.5 py-0.5 text-fg-muted">
                  {TOOL_LABELS[t] ?? t}
                </span>
              ))}
            </div>
          )}
          {message.content ? (
            <p className="text-[13px] leading-6 whitespace-pre-line text-fg">
              {message.content}
              {message.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-brand align-middle" />}
            </p>
          ) : (
            <p className="flex items-center gap-2 text-[13px] text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Ma’lumotlar tahlil qilinmoqda…
            </p>
          )}
          {res && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-fg-subtle">
              <span>{res.period.label}: {dateUz(res.period.from)} — {dateUz(res.period.to)}</span>
              <span>·</span>
              <span>{res.mode === 'demo' ? 'Hisoblangan tahlil' : res.mode === 'gemini' ? 'Gemini AI javobi' : 'AI model javobi'}</span>
              {onSpeak && (
                <button onClick={() => onSpeak(message.content)} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-muted hover:bg-surface-2" title="Ovoz chiqarish">
                  {speaking ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />} Eshitish
                </button>
              )}
            </div>
          )}
        </div>
        {res?.blocks?.map((b: AiBlock, i: number) => (
          <div key={i} className="rounded-xl border border-border bg-surface-2/40 px-3 py-2">
            <div className="flex items-center gap-2">
              <Badge tone={BLOCK_TONE[b.label] ?? 'neutral'}>{b.label}</Badge>
              <span className="text-xs font-semibold text-fg">{b.title}</span>
              {b.amount !== undefined && <span className="tabular ml-auto text-xs font-semibold text-fg">{money(b.amount)}</span>}
            </div>
            <p className="mt-1 text-xs leading-5 text-fg-muted">{b.text}</p>
          </div>
        ))}
        {res?.evidence && res.evidence.length > 0 && <EvidenceTable rows={res.evidence} />}
        {res?.missingData && res.missingData.length > 0 && (
          <div className="rounded-lg bg-warning-soft px-3 py-2 text-[11px] text-warning">
            Yetishmayotgan ma’lumot: {res.missingData.join(', ')}
          </div>
        )}
        {res?.actions && res.actions.length > 0 && (
          <div className="space-y-1.5">
            {res.actions.map((a, i) => (
              <ActionLink key={i} action={a} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatComposer({
  onSend,
  loading,
  autoSpeak,
  placeholder = 'Savolingizni yozing…',
  onVoice,
  onAnswered,
}: {
  onSend: (text: string, isVoice: boolean) => Promise<string | null>;
  loading: boolean;
  autoSpeak?: boolean;
  placeholder?: string;
  /** Reports the voice state so a robot can mirror it. */
  onVoice?: (voice: VoiceState) => void;
  /** Takes over the spoken answer (the stage speaks it once the statistics are on screen). */
  onAnswered?: (answer: string, isVoice: boolean) => void;
}) {
  const [text, setText] = useState('');
  const { listening, transcribing, speaking, supported, voiceError, listen, stopListening, speak, stopSpeaking } = useSpeech();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onVoice?.({ listening, speaking, transcribing });
  }, [listening, speaking, transcribing, onVoice]);

  const submit = async (value: string, isVoice = false) => {
    const q = value.trim();
    if (!q || loading) return;
    setText('');
    const answer = await onSend(q, isVoice);
    if (!answer) return;
    if (onAnswered) onAnswered(answer, isVoice);
    else if (autoSpeak || isVoice) void speak(answer);
  };

  const toggleMic = () => {
    if (listening) return stopListening();
    if (speaking) stopSpeaking();
    const ok = listen((transcript) => {
      if (transcript) void submit(transcript, true);
    });
    if (!ok) inputRef.current?.focus();
  };

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(text);
        }}
        className="flex items-center gap-2 rounded-full border border-border bg-surface-2/60 p-1.5 transition focus-within:border-brand/60 focus-within:bg-surface-2"
      >
        <button
          type="button"
          onClick={toggleMic}
          disabled={!supported || loading || transcribing}
          title={supported ? (listening ? 'Yozishni to‘xtatish' : 'Ovozli savol') : 'Brauzeringiz ovozli kiritishni qo‘llab-quvvatlamaydi'}
          aria-label={listening ? 'Yozishni to‘xtatish' : 'Ovozli savol'}
          className={cn(
            'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40',
            listening ? 'bg-danger text-on-danger' : 'bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg',
          )}
        >
          {listening && <span className="animate-ring absolute inset-0 rounded-full bg-danger/50" />}
          {listening ? <MicOff className="relative h-4 w-4" /> : transcribing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
        </button>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={listening ? 'Eshitilmoqda…' : transcribing ? 'Ovoz matnga aylantirilmoqda…' : placeholder}
          className="h-9 min-w-0 flex-1 bg-transparent px-1 text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none"
        />
        {speaking && (
          <button type="button" onClick={stopSpeaking} title="Ovozni to‘xtatish" className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-brand">
            <VolumeX className="h-4 w-4" />
          </button>
        )}
        <button
          type="submit"
          disabled={!text.trim() || loading}
          aria-label="Yuborish"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand transition hover:bg-brand-hover disabled:opacity-40"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
      {voiceError && <p className="mt-1.5 px-2 text-[11px] text-warning">{voiceError}</p>}
    </div>
  );
}

const CHIP_ICONS = [TrendingUp, Wallet, Users, Package, Receipt, BarChart3];
const CHIP_TONES = ['text-success', 'text-brand', 'text-accent', 'text-info', 'text-warning', 'text-danger'];

/** Suggested questions as glass pills, each with its own coloured icon. */
export function SuggestionChips({ items, onPick, onStage = false }: { items: string[]; onPick: (q: string) => void; /** The chips sit on the black robot stage: fixed light colours. */ onStage?: boolean }) {
  return (
    <div className={cn('flex gap-2', onStage ? 'no-scrollbar flex-nowrap overflow-x-auto px-3 sm:flex-wrap sm:justify-center sm:overflow-visible' : 'flex-wrap justify-center')}>
      {items.map((q, i) => {
        const Icon = CHIP_ICONS[i % CHIP_ICONS.length];
        return (
          <button
            key={q}
            onClick={() => onPick(q)}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs transition',
              onStage
                ? 'border-white/15 bg-white/10 text-white/85 backdrop-blur-sm hover:border-white/30 hover:bg-white/20 hover:text-white'
                : 'border-border bg-surface-2/60 text-fg-muted hover:border-border-strong hover:bg-surface-3 hover:text-fg',
            )}
          >
            <Icon className={cn('h-3.5 w-3.5 shrink-0', onStage ? 'text-brand' : CHIP_TONES[i % CHIP_TONES.length])} />
            {q}
          </button>
        );
      })}
    </div>
  );
}

/** The robot on its black stage, with the state caption underneath. */
export function RobotPanel({ state, size = 220, onClick }: { state: RobotState; size?: number; onClick?: () => void }) {
  return (
    <div className="flex flex-col items-center">
      <div className="stage overflow-hidden rounded-[28px] transition-[width,height] duration-300" style={{ width: size, height: size }}>
        <Robot3D state={state} size={size} onClick={onClick} label={`AI CFO yordamchi — ${ROBOT_STATE_LABELS[state]}`} />
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-fg-muted">
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ROBOT_STATE_COLORS[state] }} />
        {ROBOT_STATE_LABELS[state]}
      </div>
    </div>
  );
}

/* ───────────── Floating voice assistant ───────────── */

export function VoiceAssistant() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { messages, loading, error, send } = useAiChat();
  const [voice, setVoice] = useState<VoiceState>({ listening: false, speaking: false, transcribing: false });
  const listRef = useRef<HTMLDivElement>(null);

  const onVoice = useCallback((v: VoiceState) => setVoice(v), []);
  const last = messages[messages.length - 1];
  const warning = !!last && last.role === 'assistant' && !last.streaming && ((last.response?.missingData?.length ?? 0) > 0 || !!last.response?.providerNote);
  const mood = robotMood({
    error,
    loading: loading || voice.transcribing,
    listening: voice.listening,
    speaking: voice.speaking,
    warning,
  });

  // follow new messages inside the panel only
  useEffect(() => {
    const list = listRef.current;
    if (list && messages.length) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [messages, open]);

  // the AI CFO page has the full-size robot: no second one floating over it
  if (pathname?.startsWith('/ai-cfo')) return null;

  return (
    <div className="no-print fixed right-4 bottom-4 z-40">
      {open ? (
        <div className="glass animate-fade flex h-[min(640px,calc(100dvh-2rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl shadow-2xl">
          <div className="flex items-center gap-2.5 border-b border-border bg-gradient-to-r from-brand-soft via-accent-soft to-transparent px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg">Ovozli yordamchi AI CFO</div>
              <div className="text-[11px] text-fg-muted">Mikrofon orqali savol bering</div>
            </div>
            <button onClick={() => setOpen(false)} className="rounded-full p-1 text-fg-subtle hover:bg-surface-2" aria-label="Yopish">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="relative flex shrink-0 justify-center border-b border-border py-3">
            <RobotPanel state={mood} size={220} />
          </div>
          <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {!messages.length && (
              <div className="space-y-3">
                <p className="px-1 text-center text-xs leading-5 text-fg-muted">
                  Assalomu alaykum! Moliyaviy holat, foyda, qarzdorlik yoki ombor bo‘yicha savol bering.
                </p>
                <SuggestionChips items={['Bu oy qancha foyda qildik?', 'Hozir qancha pul bor?', 'Qaysi mijozlar qarzdor?']} onPick={(q) => void send(q)} />
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
            {error && <div className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
          </div>
          <div className="border-t border-border p-2">
            <ChatComposer onSend={send} loading={loading} autoSpeak onVoice={onVoice} />
            <button onClick={() => router.push('/ai-cfo')} className="mt-1.5 flex w-full items-center justify-center gap-1 text-[11px] font-medium text-brand hover:underline">
              <Sparkles className="h-3 w-3" /> To‘liq AI CFO sahifasini ochish
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="group flex items-center gap-2 rounded-full border border-border bg-surface py-1 pr-4 pl-1 shadow-lg transition hover:border-border-strong"
          aria-label="Ovozli yordamchi AI CFO"
        >
          <span className="stage relative block h-12 w-12 overflow-hidden rounded-full">
            <RobotPoster src="/ai-robot.png" alt="AI CFO yordamchi" />
          </span>
          <span className="text-xs font-medium text-fg">Ovozli yordamchi AI CFO</span>
        </button>
      )}
    </div>
  );
}
