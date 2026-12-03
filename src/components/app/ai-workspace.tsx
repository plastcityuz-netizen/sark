'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquarePlus, Square, Trash2 } from 'lucide-react';
import { api } from '@/lib/api-client';
import { dateTimeUz } from '@/lib/format';
import { Card } from '@/components/ui/primitives';
import { ChatComposer, MessageBubble, RobotPanel, SuggestionChips, useAiChat, useSpeech, type ChatMessage, type VoiceState } from './ai-chat';
import { robotMood } from '@/components/robot';

interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export function AiWorkspace({
  suggestions,
  conversations,
  allowance,
}: {
  suggestions: string[];
  conversations: Conversation[];
  allowance?: { used: number; limit: number; remaining: number; status: string } | null;
}) {
  const { messages, loading, error, conversationId, send, stop, reset, load } = useAiChat();
  const { speak, speaking } = useSpeech();
  const [history, setHistory] = useState(conversations);
  const [voice, setVoice] = useState<VoiceState>({ listening: false, speaking: false, transcribing: false });
  const [celebrate, setCelebrate] = useState(false);
  const onVoice = useCallback((v: VoiceState) => setVoice(v), []);
  const bottomRef = useRef<HTMLDivElement>(null);
  const celebrateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => () => {
    if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const rows = await api.get<Conversation[]>('/ai/conversations');
      setHistory(rows);
    } catch {
      // the sidebar list is not critical
    }
  }, []);

  const handleSend = useCallback(
    async (question: string, isVoice: boolean) => {
      const answer = await send(question, isVoice);
      if (answer) {
        setCelebrate(true);
        if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
        celebrateTimer.current = setTimeout(() => setCelebrate(false), 2600);
        void refreshHistory();
      }
      return answer;
    },
    [refreshHistory, send],
  );

  const openConversation = async (id: string) => {
    const res = await api.get<{ messages: Array<{ id: string; role: string; content: string; is_voice: number }> }>(`/ai/conversations/${id}`);
    const items: ChatMessage[] = res.messages.map((m) => ({ id: m.id, role: m.role === 'user' ? 'user' : 'assistant', content: m.content, isVoice: m.is_voice === 1 }));
    load(items, id);
  };

  const deleteConversation = async (id: string) => {
    await api.del(`/ai/conversations/${id}`);
    setHistory((prev) => prev.filter((c) => c.id !== id));
    if (id === conversationId) reset();
  };

  const last = messages[messages.length - 1];
  const warning = !!last && last.role === 'assistant' && !last.streaming && ((last.response?.missingData?.length ?? 0) > 0 || !!last.response?.providerNote);
  const state = robotMood({
    error,
    loading: loading || voice.transcribing,
    listening: voice.listening,
    speaking: voice.speaking || speaking,
    celebrate,
    warning,
    asleep: !messages.length,
  });

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
      <Card className="flex h-[calc(100dvh-13rem)] min-h-[560px] flex-col lg:col-span-3">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {!messages.length ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
              <RobotPanel state={state} size={220} />
              <div>
                <h2 className="text-base font-semibold text-fg">Assalomu alaykum! Men sizning AI CFO yordamchingizman.</h2>
                <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-fg-muted">
                  Foyda, xarajat, qarzdorlik, pul oqimi, ombor, soliqlar va ishlab chiqarish bo‘yicha savol bering — javoblar jonli buxgalteriya ma’lumotlaridan hisoblanadi.
                </p>
              </div>
              <div className="max-w-2xl">
                <SuggestionChips items={suggestions} onPick={(q) => void handleSend(q, false)} />
              </div>
            </div>
          ) : (
            <>
              <div className="flex justify-center">
                <RobotPanel state={state} size={150} />
              </div>
              {messages.map((m) => (
                <MessageBubble key={m.id} message={m} onSpeak={speak} speaking={speaking} />
              ))}
            </>
          )}
          {loading && !messages.some((m) => m.streaming) && (
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Tahlil qilinmoqda…
            </div>
          )}
          {error && <div className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
          <div ref={bottomRef} />
        </div>
        <div className="border-t border-border p-3">
          <ChatComposer onSend={handleSend} loading={loading} placeholder="Masalan: Bu oy qancha foyda qildik?" onVoice={onVoice} />
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-fg-subtle">
            <span>Mikrofon tugmasi orqali ovozli savol berish mumkin.</span>
            {loading ? (
              <button onClick={stop} className="inline-flex items-center gap-1 text-fg-muted hover:text-danger">
                <Square className="h-3 w-3" /> To‘xtatish
              </button>
            ) : allowance ? (
              <span className="tabular">AI so‘rovlar: {allowance.used} / {allowance.limit}</span>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <button
            onClick={reset}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover"
          >
            <MessageSquarePlus className="h-4 w-4" /> Yangi suhbat
          </button>
          <div className="mt-3 space-y-1">
            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Suhbatlar tarixi</div>
            {history.map((c) => (
              <div key={c.id} className="group flex items-start gap-1">
                <button
                  onClick={() => void openConversation(c.id)}
                  className={`min-w-0 flex-1 rounded-lg px-2 py-2 text-left transition hover:bg-surface-2 ${c.id === conversationId ? 'bg-brand-soft text-brand' : 'text-fg-muted'}`}
                >
                  <div className="truncate text-xs font-medium">{c.title}</div>
                  <div className="text-[10px] text-fg-subtle">{dateTimeUz(c.updated_at)}</div>
                </button>
                <button
                  onClick={() => void deleteConversation(c.id)}
                  className="mt-1.5 hidden rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-danger group-hover:block"
                  title="Suhbatni o‘chirish"
                  aria-label="Suhbatni o‘chirish"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {!history.length && <p className="px-1 py-2 text-xs text-fg-muted">Hozircha suhbatlar yo‘q.</p>}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold text-fg">Qanday ishlaydi?</div>
          <ul className="mt-2 space-y-1.5 text-[11px] leading-5 text-fg-muted">
            <li>• Savol o‘zbek tilida yoziladi yoki ovoz bilan aytiladi.</li>
            <li>• Tahlil faqat sizning kompaniyangiz yozuvlariga asoslanadi.</li>
            <li>• Javobdagi “Manba” teglari qaysi ma’lumotlar o‘qilganini ko‘rsatadi.</li>
            <li>• Harakat tugmalari tegishli hisobot yoki hujjatni ochadi.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
