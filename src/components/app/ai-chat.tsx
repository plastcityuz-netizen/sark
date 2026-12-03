'use client';

/**
 * AI CFO chat: text + voice. Voice input uses the Web Speech API
 * (SpeechRecognition) and answers can be read aloud (speechSynthesis).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Bot, Loader2, Mic, MicOff, Send, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type { AiAction, AiBlock, AiResponse, EvidenceRecord } from '@/lib/ai/engine';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateUz, money } from '@/lib/format';
import { Badge } from '@/components/ui/primitives';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isVoice?: boolean;
  response?: AiResponse;
}

/* ───────────── Speech ───────────── */

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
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

export function useSpeech() {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [supported] = useState(() => getRecognition() !== null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const listen = useCallback((onText: (text: string) => void) => {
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
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
    return true;
  }, []);

  const stopListening = useCallback(() => {
    recRef.current?.stop();
    setListening(false);
  }, []);

  const speak = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'uz-UZ';
    u.rate = 1.02;
    const voices = window.speechSynthesis.getVoices();
    const uz = voices.find((v) => v.lang.toLowerCase().startsWith('uz'));
    const ru = voices.find((v) => v.lang.toLowerCase().startsWith('ru'));
    if (uz) u.voice = uz;
    else if (ru) u.voice = ru;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  return { listening, speaking, supported, listen, stopListening, speak, stopSpeaking };
}

/* ───────────── Chat state ───────────── */

export function useAiChat(periodKey?: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (question: string, isVoice = false): Promise<string | null> => {
      const q = question.trim();
      if (!q || loading) return null;
      setError(null);
      const userMsg: ChatMessage = { id: `u${Date.now()}`, role: 'user', content: q, isVoice };
      setMessages((prev) => [...prev, userMsg]);
      setLoading(true);
      try {
        const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
        const res = await api.post<AiResponse & { conversationId?: string }>('/ai/ask', { question: q, periodKey, history, conversationId, isVoice });
        setConversationId(res.conversationId);
        setMessages((prev) => [...prev, { id: `a${Date.now()}`, role: 'assistant', content: res.answer, response: res }]);
        return res.answer;
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'AI javobida xatolik');
        return null;
      } finally {
        setLoading(false);
      }
    },
    [conversationId, loading, messages, periodKey],
  );

  const reset = useCallback(() => {
    setMessages([]);
    setConversationId(undefined);
    setError(null);
  }, []);

  const load = useCallback((items: ChatMessage[], id?: string) => {
    setMessages(items);
    setConversationId(id);
    setError(null);
  }, []);

  return { messages, loading, error, conversationId, send, reset, load };
}

/* ───────────── Rendering ───────────── */

const BLOCK_TONE: Record<string, 'info' | 'warning' | 'success' | 'brand'> = { FAKT: 'info', TAXMIN: 'warning', TAVSIYA: 'success', Insight: 'brand' };

function ActionLink({ action }: { action: AiAction }) {
  const p = action.params ?? {};
  let href = '/app';
  if (action.type === 'report') {
    const qs = new URLSearchParams({ report: String(p.report ?? '') });
    for (const k of ['from', 'to', 'asOf', 'accountId']) if (p[k]) qs.set(k, String(p[k]));
    href = `/app/reports?${qs.toString()}`;
  } else if (action.type === 'payment_request') href = '/app/payments?new=1';
  else if (action.type === 'purchase_request') href = '/app/orders?type=purchase&new=1';
  else if (action.type === 'reminder') href = '/app/invoices?type=sales&status=overdue';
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

function EvidenceTable({ rows }: { rows: EvidenceRecord[] }) {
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

export function MessageBubble({ message, onSpeak }: { message: ChatMessage; onSpeak?: (text: string) => void }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-[13px] text-white">
          {message.isVoice && <Mic className="mr-1.5 inline h-3 w-3 opacity-80" />}
          {message.content}
        </div>
      </div>
    );
  }
  const res = message.response;
  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
        <Bot className="h-4 w-4" />
      </span>
      <div className="min-w-0 max-w-[92%] space-y-2.5">
        <div className="rounded-2xl rounded-tl-sm border border-border bg-surface px-3.5 py-2.5">
          <p className="text-[13px] leading-6 text-fg">{message.content}</p>
          {res && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-fg-subtle">
              <span>{res.period.label}: {dateUz(res.period.from)} — {dateUz(res.period.to)}</span>
              <span>·</span>
              <span>{res.mode === 'provider' ? 'AI model javobi' : 'Hisoblangan tahlil'}</span>
              {onSpeak && (
                <button onClick={() => onSpeak(message.content)} className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-muted hover:bg-surface-2" title="Ovoz chiqarish">
                  <Volume2 className="h-3 w-3" /> Eshitish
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

export function ChatComposer({ onSend, loading, autoSpeak, placeholder = 'Savolingizni yozing…' }: { onSend: (text: string, isVoice: boolean) => Promise<string | null>; loading: boolean; autoSpeak?: boolean; placeholder?: string }) {
  const [text, setText] = useState('');
  const { listening, speaking, supported, listen, stopListening, speak, stopSpeaking } = useSpeech();
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (value: string, isVoice = false) => {
    const q = value.trim();
    if (!q || loading) return;
    setText('');
    const answer = await onSend(q, isVoice);
    if (answer && (autoSpeak || isVoice)) speak(answer);
  };

  const toggleMic = () => {
    if (listening) return stopListening();
    const ok = listen((transcript) => {
      void submit(transcript, true);
    });
    if (!ok) inputRef.current?.focus();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(text);
      }}
      className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-2 shadow-sm focus-within:border-brand/60"
    >
      <button
        type="button"
        onClick={toggleMic}
        disabled={!supported || loading}
        title={supported ? (listening ? 'Yozishni to‘xtatish' : 'Ovozli savol') : 'Brauzeringiz ovozli kiritishni qo‘llab-quvvatlamaydi'}
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-40',
          listening ? 'animate-pulse bg-danger text-white' : 'bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg',
        )}
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={listening ? 'Eshitilmoqda…' : placeholder}
        className="h-9 min-w-0 flex-1 bg-transparent px-1 text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none"
        maxLength={500}
      />
      {speaking && (
        <button type="button" onClick={stopSpeaking} className="flex h-9 w-9 items-center justify-center rounded-xl bg-warning-soft text-warning" title="Ovozni to‘xtatish">
          <VolumeX className="h-4 w-4" />
        </button>
      )}
      <button type="submit" disabled={loading || !text.trim()} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-white transition hover:bg-brand-hover disabled:opacity-40" aria-label="Yuborish">
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      </button>
    </form>
  );
}

export function SuggestionChips({ items, onPick }: { items: string[]; onPick: (q: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((q) => (
        <button key={q} onClick={() => onPick(q)} className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-fg-muted transition hover:border-brand/40 hover:bg-brand-soft/50 hover:text-brand">
          {q}
        </button>
      ))}
    </div>
  );
}

/* ───────────── Floating voice assistant ───────────── */

export function VoiceAssistant() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { messages, loading, error, send } = useAiChat();
  const { speak } = useSpeech();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  return (
    <div className="no-print fixed right-4 bottom-4 z-40">
      {open ? (
        <div className="animate-fade flex h-[520px] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
          <div className="flex items-center gap-2.5 border-b border-border bg-gradient-to-r from-brand-soft to-surface px-3.5 py-2.5">
            <img src="/ai-robot-avatar.png" alt="" className="h-8 w-8 rounded-full object-cover" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-fg">Ovozli yordamchi AI CFO</div>
              <div className="text-[11px] text-fg-muted">Mikrofon orqali savol bering</div>
            </div>
            <button onClick={() => setOpen(false)} className="rounded-lg p-1 text-fg-subtle hover:bg-surface-2" aria-label="Yopish">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {!messages.length && (
              <div className="space-y-3">
                <div className="flex items-center gap-3 rounded-xl bg-surface-2/60 p-3">
                  <img src="/ai-robot.png" alt="" className="h-14 w-auto" />
                  <p className="text-xs leading-5 text-fg-muted">Assalomu alaykum! Moliyaviy holat, foyda, qarzdorlik yoki ombor bo‘yicha savol bering.</p>
                </div>
                <SuggestionChips items={['Bu oy qancha foyda qildik?', 'Hozir qancha pul bor?', 'Qaysi mijozlar qarzdor?']} onPick={(q) => void send(q)} />
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} onSpeak={speak} />
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-fg-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Tahlil qilinmoqda…
              </div>
            )}
            {error && <div className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
            <div ref={bottomRef} />
          </div>
          <div className="border-t border-border p-2">
            <ChatComposer onSend={send} loading={loading} autoSpeak />
            <button onClick={() => router.push('/app/ai')} className="mt-1.5 flex w-full items-center justify-center gap-1 text-[11px] font-medium text-brand hover:underline">
              <Sparkles className="h-3 w-3" /> To‘liq AI CFO sahifasini ochish
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setOpen(true)}
          className="group flex items-center gap-2 rounded-full border border-border bg-surface py-1.5 pr-3.5 pl-1.5 shadow-lg transition hover:border-brand/40"
          aria-label="Ovozli yordamchi AI CFO"
        >
          <img src="/ai-robot-avatar.png" alt="" className="h-9 w-9 rounded-full object-cover" />
          <span className="text-xs font-medium text-fg">Ovozli yordamchi AI CFO</span>
        </button>
      )}
    </div>
  );
}
