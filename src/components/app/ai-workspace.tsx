'use client';

import { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, MessageSquarePlus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api-client';
import { dateTimeUz } from '@/lib/format';
import { Card } from '@/components/ui/primitives';
import { ChatComposer, MessageBubble, SuggestionChips, useAiChat, useSpeech, type ChatMessage } from './ai-chat';

interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export function AiWorkspace({ suggestions, conversations }: { suggestions: string[]; conversations: Conversation[] }) {
  const { messages, loading, error, conversationId, send, reset, load } = useAiChat();
  const { speak } = useSpeech();
  const [history, setHistory] = useState(conversations);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const openConversation = async (id: string) => {
    const res = await api.get<{ messages: Array<{ id: string; role: string; content: string; is_voice: number }> }>(`/ai/conversations/${id}`);
    const items: ChatMessage[] = res.messages.map((m) => ({ id: m.id, role: m.role === 'user' ? 'user' : 'assistant', content: m.content, isVoice: m.is_voice === 1 }));
    load(items, id);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
      <Card className="flex h-[calc(100dvh-13rem)] min-h-[520px] flex-col lg:col-span-3">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {!messages.length ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
              <img src="/ai-robot.png" alt="AI CFO" className="h-36 w-auto" />
              <div>
                <h2 className="text-base font-semibold text-fg">Assalomu alaykum! Men sizning AI CFO yordamchingizman.</h2>
                <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-fg-muted">
                  Foyda, xarajat, qarzdorlik, pul oqimi, ombor, soliqlar va ishlab chiqarish bo‘yicha savol bering — javoblar jonli buxgalteriya ma’lumotlaridan hisoblanadi.
                </p>
              </div>
              <div className="max-w-2xl">
                <SuggestionChips items={suggestions} onPick={(q) => void send(q)} />
              </div>
            </div>
          ) : (
            messages.map((m) => <MessageBubble key={m.id} message={m} onSpeak={speak} />)
          )}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Tahlil qilinmoqda…
            </div>
          )}
          {error && <div className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</div>}
          <div ref={bottomRef} />
        </div>
        <div className="border-t border-border p-3">
          <ChatComposer onSend={send} loading={loading} placeholder="Masalan: Bu oy qancha foyda qildik?" />
          <p className="mt-1.5 text-center text-[11px] text-fg-subtle">Mikrofon tugmasi orqali ovozli savol berish mumkin. Javoblar hisobotlarga havola qiladi.</p>
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-4">
          <button
            onClick={reset}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2 text-xs font-medium text-white hover:bg-brand-hover"
          >
            <MessageSquarePlus className="h-4 w-4" /> Yangi suhbat
          </button>
          <div className="mt-3 space-y-1">
            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Suhbatlar tarixi</div>
            {history.map((c) => (
              <button
                key={c.id}
                onClick={() => void openConversation(c.id)}
                className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-surface-2 ${c.id === conversationId ? 'bg-brand-soft text-brand' : 'text-fg-muted'}`}
              >
                <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{c.title}</div>
                  <div className="text-[10px] text-fg-subtle">{dateTimeUz(c.updated_at)}</div>
                </div>
              </button>
            ))}
            {!history.length && <p className="px-1 py-2 text-xs text-fg-muted">Hozircha suhbatlar yo‘q.</p>}
          </div>
          {history.length > 0 && (
            <button onClick={() => setHistory([])} className="mt-2 hidden items-center gap-1 text-[11px] text-fg-subtle hover:text-danger">
              <Trash2 className="h-3 w-3" /> Ro‘yxatni tozalash
            </button>
          )}
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold text-fg">Qanday ishlaydi?</div>
          <ul className="mt-2 space-y-1.5 text-[11px] leading-5 text-fg-muted">
            <li>• Savol o‘zbek tilida yoziladi yoki ovoz bilan aytiladi.</li>
            <li>• Tahlil faqat sizning kompaniyangiz yozuvlariga asoslanadi.</li>
            <li>• Har bir javobda FAKT, TAXMIN va TAVSIYA bloklari ajratilgan.</li>
            <li>• Harakat tugmalari tegishli hisobot yoki hujjatni ochadi.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
