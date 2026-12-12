'use client';

/**
 * AI CFO — the robot's stage.
 *
 * The robot fills the stage and answers the question: it listens and thinks in
 * the middle of the page, then walks aside while the statistics panel appears
 * next to it, and only then explains the figures (spoken when the question was
 * asked by voice). The answer panel is opaque: on phones it covers the whole
 * screen, on wide screens the robot stands beside it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, Bot, ChevronDown, Loader2, Maximize2, MessageSquarePlus, Minimize2, Square, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import type { AiBlock, AiChart, AiStat } from '@/lib/ai/engine';
import { api } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { dateTimeUz, dateUz, money, moneyShort, num } from '@/lib/format';
import { Badge, Card } from '@/components/ui/primitives';
import { Robot3D, ROBOT_STATE_COLORS, ROBOT_STATE_LABELS, robotMood, type RobotAnchor, type RobotPresent } from '@/components/robot';
import { ActionLink, BLOCK_TONE, ChatComposer, EvidenceTable, useAiChat, useSpeech, type ChatMessage, type VoiceState } from './ai-chat';

interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

type Aside = RobotAnchor & { present: RobotPresent };

/** Waiting for a question: the robot stands in the middle, a little lower so the greeting clears its head. */
const IDLE: RobotAnchor = { x: 0, y: -0.03, zoom: 0.86 };
/** A question has been asked: it comes forward, full size. */
const LISTENING: RobotAnchor = { x: 0, y: 0, zoom: 0.95 };
/** Until the panel has been measured (it is laid out by CSS, the robot follows). */
const FALLBACK_ASIDE: Aside = { x: -0.54, y: 0, zoom: 0.9, present: 'right' };
/** The robot's size on the stage at zoom 1: height and width as a fraction of the stage height. */
const ROBOT_HEIGHT = 0.82;
const ROBOT_WIDTH = 0.7;
const SIGNED_PERCENTS = new Set(['growth']);

/**
 * The beams behind the robot: colour, width, direction, start offset and
 * brightness. They all cross at the same speed and one after another, like
 * waves, so the rhythm is regular and nothing pops up at random.
 */
const STAGE_BEAM_PERIOD = 40;
const STAGE_BEAMS = [
  { cls: 'b1', rgb: '168 85 247', w: '22vmax', angle: '-33deg', delay: '0s', alpha: '0.55' },
  { cls: 'b2', rgb: '255 46 154', w: '14vmax', angle: '-27deg', delay: '-8s', alpha: '0.5' },
  { cls: 'b3', rgb: '109 40 217', w: '30vmax', angle: '-37deg', delay: '-16s', alpha: '0.5' },
  { cls: 'b4', rgb: '217 70 239', w: '10vmax', angle: '-31deg', delay: '-24s', alpha: '0.4' },
  { cls: 'b5', rgb: '59 130 246', w: '16vmax', angle: '-35deg', delay: '-32s', alpha: '0.3' },
];

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Matches a media query on the client (false while rendering on the server). */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [query]);
  return matches;
}

const TONE_TEXT: Record<string, string> = {
  brand: 'text-brand',
  success: 'text-success',
  danger: 'text-danger',
  warning: 'text-warning',
  info: 'text-info',
  neutral: 'text-fg',
};

/** The figure itself and its unit, so the unit can be set smaller than the number. */
function statParts(stat: AiStat, value: number): [string, string] {
  if (stat.kind === 'money') return [moneyShort(value, false), 'so‘m'];
  if (stat.kind === 'percent') {
    const sign = SIGNED_PERCENTS.has(stat.key) ? (value > 0 ? '+' : value < 0 ? '−' : '') : '';
    return [`${sign}${Math.abs(value).toFixed(1).replace('.', ',')}`, '%'];
  }
  return [num(value), ''];
}

/** Counts up to the figure while the tile fades in. */
function useCountUp(value: number, active: boolean, duration = 700): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!active) {
      setShown(0);
      return;
    }
    if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setShown(value * (1 - (1 - p) ** 3));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, active, duration]);
  return shown;
}

function StatTile({ stat, shown }: { stat: AiStat; shown: boolean }) {
  const numeric = typeof stat.value === 'number';
  const value = useCountUp(typeof stat.value === 'number' ? stat.value : 0, shown);
  const [figure, unit] = numeric ? statParts(stat, value) : [stat.value, ''];
  return (
    <div className={cn('rounded-xl border border-border bg-surface-2/60 px-3 py-1.5 transition-all duration-500 lg:py-2.5', shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0')}>
      <div className="short:flex short:items-baseline short:justify-between short:gap-2">
        <div className="min-w-0 truncate text-[11px] text-fg-muted">{stat.label}</div>
        <div className={cn('tabular truncate text-base font-semibold lg:mt-0.5 lg:text-xl short:mt-0 short:shrink-0 short:text-sm', TONE_TEXT[stat.tone ?? 'neutral'])} title={numeric ? String(stat.value) : undefined}>
          {figure}
          {unit && <span className="ml-1 text-xs font-normal text-fg-subtle">{unit}</span>}
        </div>
      </div>
    </div>
  );
}

function StatChart({ chart, shown, limit }: { chart: AiChart; shown: boolean; limit?: number }) {
  const max = Math.max(...chart.items.map((i) => Math.abs(i.value)), 1);
  const items = limit ? chart.items.slice(0, limit) : chart.items;
  const hidden = chart.items.length - items.length;
  return (
    <div className={cn('rounded-xl border border-border bg-surface-2/40 px-3 py-2 transition-all duration-500 sm:py-2.5', shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0')}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-fg-muted sm:mb-2">
        <BarChart3 className="h-3.5 w-3.5 text-brand" />
        {chart.title}
        {hidden > 0 && <span className="ml-auto font-normal text-fg-subtle">+{hidden} ta</span>}
      </div>
      <div className="space-y-1.5 sm:space-y-2">
        {items.map((item, i) => (
          <div key={`${item.label}-${i}`}>
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="truncate text-fg-muted" title={item.label}>
                {item.label}
              </span>
              <span className="tabular shrink-0 font-medium text-fg">{chart.kind === 'money' ? moneyShort(item.value) : num(item.value)}</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-3 sm:h-1.5">
              <div
                className={cn('h-full rounded-full transition-[width] duration-700 ease-out', item.value < 0 ? 'bg-danger' : 'bg-[linear-gradient(90deg,#a855f7,#f472b6)]')}
                style={{ width: shown ? `${Math.max(3, (Math.abs(item.value) / max) * 100)}%` : '0%', transitionDelay: `${i * 90}ms` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BlockCard({ block, shown }: { block: AiBlock; shown: boolean }) {
  return (
    <div className={cn('rounded-xl border border-border bg-surface-2/40 px-3 py-2 transition-all duration-500', shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0')}>
      <div className="flex items-center gap-2">
        <Badge tone={BLOCK_TONE[block.label] ?? 'neutral'}>{block.label}</Badge>
        <span className="min-w-0 text-xs font-semibold text-fg">{block.title}</span>
        {block.amount !== undefined && <span className="tabular ml-auto shrink-0 text-xs font-semibold text-fg">{moneyShort(block.amount)}</span>}
      </div>
      <p className="mt-1 text-xs leading-5 text-fg-muted">{block.text}</p>
    </div>
  );
}

export function AiWorkspace({
  conversations,
  allowance,
  userName,
  companyName,
}: {
  conversations: Conversation[];
  allowance?: { used: number; limit: number; remaining: number; status: string } | null;
  /** Shown in the greeting. */
  userName?: string;
  companyName?: string;
}) {
  const { messages, loading, error, conversationId, send, stop, reset, load } = useAiChat();
  const { speak, speaking, stopSpeaking } = useSpeech();
  const [history, setHistory] = useState(conversations);
  const [voice, setVoice] = useState<VoiceState>({ listening: false, speaking: false, transcribing: false });
  const [celebrate, setCelebrate] = useState(false);
  /** The answer on the panel. */
  const [shownId, setShownId] = useState<string | null>(null);
  /** The user enlarged the robot: the panel is tucked away. */
  const [zoomed, setZoomed] = useState(false);
  const [statsStep, setStatsStep] = useState(0);
  const [explaining, setExplaining] = useState(false);
  const [blocksStep, setBlocksStep] = useState(0);
  const [aside, setAside] = useState<Aside>(FALLBACK_ASIDE);
  const [more, setMore] = useState(false);
  /** The answer covers the whole stage (always on phones, optional on wide screens). */
  const [fullscreen, setFullscreen] = useState(false);
  /** Small screens: the panel shows the figures and the explanation together, the chart and details below. */
  const narrow = useMedia('(max-width: 639px), (max-height: 540px)');
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const presentedRef = useRef<string | null>(null);
  const pendingSpeech = useRef<string | null>(null);
  const [speechTick, setSpeechTick] = useState(0);
  const instantRef = useRef(false);
  const syncMore = useCallback(() => {
    const el = listRef.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 32);
  }, []);
  const celebrateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onVoice = useCallback((v: VoiceState) => setVoice(v), []);

  /* ── what is on the panel ── */
  const lastAnswer = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && !m.streaming) return m;
    }
    return null;
  }, [messages]);
  const shown = useMemo(() => messages.find((m) => m.id === shownId) ?? null, [messages, shownId]);
  const shownIndex = shown ? messages.findIndex((m) => m.id === shown.id) : -1;
  const questionOf = useCallback(
    (index: number) => {
      for (let i = index - 1; i >= 0; i--) if (messages[i].role === 'user') return messages[i];
      return null;
    },
    [messages],
  );
  const question = shownIndex >= 0 ? questionOf(shownIndex) : null;
  const res = shown?.response;
  const explanation = res?.explanation || shown?.content || '';
  const stats = res?.stats ?? [];
  const chart = res?.chart ?? null;
  const blocks = res?.blocks ?? [];
  const evidence = res?.evidence ?? [];
  const actions = res?.actions ?? [];
  const notes = [...(res?.missingData ?? []), ...(res?.providerNote ? [res.providerNote] : [])];
  const statsTotal = stats.length + (chart && !narrow ? 1 : 0);
  const blocksTotal = blocks.length + (evidence.length ? 1 : 0) + (actions.length ? 1 : 0) + (notes.length ? 1 : 0);
  const revealed = !!shown && statsStep >= statsTotal && explaining && blocksStep >= blocksTotal;
  const panelOpen = !!shown && !zoomed;
  const waiting = !messages.length;
  const pending = messages.find((m) => m.streaming);
  const lastQuestion = useMemo(() => [...messages].reverse().find((m) => m.role === 'user') ?? null, [messages]);
  const earlier = useMemo(() => messages.filter((m) => m.role === 'assistant' && !m.streaming && m.id !== shownId).slice(-4), [messages, shownId]);

  /* ── the robot follows the panel: wherever CSS puts it, the robot stands beside it ── */
  useIsomorphicLayoutEffect(() => {
    const stage = stageRef.current;
    const panel = panelRef.current;
    if (!stage || !panel) return;
    const measure = () => {
      const sw = stage.clientWidth || 1;
      const sh = stage.clientHeight || 1;
      const side = panel.offsetLeft >= sw * 0.3;
      // the free space beside the panel decides how large the robot can stand there
      const freeW = side ? panel.offsetLeft : sw;
      const freeH = side ? sh : panel.offsetTop;
      const zoom = 0.92 * Math.max(0.3, Math.min(1, freeW / (ROBOT_WIDTH * ROBOT_HEIGHT * sh), freeH / (ROBOT_HEIGHT * sh)));
      setAside({ x: side ? panel.offsetLeft / sw - 1.012 : 0, y: side ? 0 : panel.offsetTop / sh - 1, zoom, present: side ? 'right' : 'down' });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    ro.observe(panel);
    return () => ro.disconnect();
  }, []);

  /* ── presentation timeline ── */
  const present = useCallback((id: string, instant = false) => {
    instantRef.current = instant;
    setShownId(id);
    setZoomed(false);
    setStatsStep(instant ? 999 : 0);
    setBlocksStep(instant ? 999 : 0);
    setExplaining(instant);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [shownId, statsStep, blocksStep, explaining]);

  // a new answer has arrived: the robot steps aside and the statistics come up one by one
  useEffect(() => {
    if (!lastAnswer || lastAnswer.id === presentedRef.current) return;
    presentedRef.current = lastAnswer.id;
    present(lastAnswer.id);
  }, [lastAnswer, present]);

  useEffect(() => {
    if (!shownId || instantRef.current) return;
    let next: ReturnType<typeof setTimeout>;
    let n = 0;
    const first = setTimeout(function tick() {
      n += 1;
      setStatsStep(n);
      if (n < statsTotal) next = setTimeout(tick, 110);
    }, 260);
    return () => {
      clearTimeout(first);
      clearTimeout(next);
    };
  }, [shownId, statsTotal]);

  // the statistics are on screen: the whole explanation appears at once, so it is read from its first line
  useEffect(() => {
    if (!shownId || explaining || statsStep < statsTotal) return;
    const timer = setTimeout(() => setExplaining(true), statsTotal ? 240 : 150);
    return () => clearTimeout(timer);
  }, [shownId, explaining, statsStep, statsTotal]);

  // …and the detail cards follow right after it
  useEffect(() => {
    if (!explaining || blocksStep >= blocksTotal) return;
    const timer = setTimeout(() => setBlocksStep((n) => n + 1), 90);
    return () => clearTimeout(timer);
  }, [explaining, blocksStep, blocksTotal]);

  // more detail waits under the explanation: offer a way down to it
  useEffect(() => {
    const el = listRef.current;
    if (!el || !panelOpen) return;
    syncMore();
    const ro = new ResizeObserver(syncMore);
    ro.observe(el);
    return () => ro.disconnect();
  }, [panelOpen, shownId, blocksStep, statsStep, syncMore]);

  useEffect(() => {
    if (!revealed) return;
    setCelebrate(true);
    if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
    celebrateTimer.current = setTimeout(() => setCelebrate(false), 2400);
  }, [revealed, shownId]);

  useEffect(
    () => () => {
      if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
    },
    [],
  );

  // a question asked by voice is answered out loud once the explanation starts
  useEffect(() => {
    if (!explaining || !pendingSpeech.current) return;
    const text = pendingSpeech.current;
    pendingSpeech.current = null;
    void speak(text);
  }, [explaining, speechTick, speak]);

  /* ── actions ── */
  const clearPresentation = useCallback(() => {
    setShownId(null);
    setZoomed(false);
    setExplaining(false);
    setStatsStep(0);
    setBlocksStep(0);
    setCelebrate(false);
    pendingSpeech.current = null;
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
    async (q: string, isVoice: boolean) => {
      clearPresentation();
      const answer = await send(q, isVoice);
      if (answer) void refreshHistory();
      return answer;
    },
    [clearPresentation, refreshHistory, send],
  );

  const handleAnswered = useCallback((answer: string, isVoice: boolean) => {
    if (!isVoice) return;
    pendingSpeech.current = answer;
    setSpeechTick((n) => n + 1);
  }, []);

  const startOver = useCallback(() => {
    clearPresentation();
    presentedRef.current = null;
    reset();
  }, [clearPresentation, reset]);

  const openConversation = async (id: string) => {
    const res = await api.get<{ messages: Array<{ id: string; role: string; content: string; is_voice: number }> }>(`/ai/conversations/${id}`);
    const items: ChatMessage[] = res.messages.map((m) => ({ id: m.id, role: m.role === 'user' ? 'user' : 'assistant', content: m.content, isVoice: m.is_voice === 1 }));
    clearPresentation();
    presentedRef.current = null;
    load(items, id);
  };

  const deleteConversation = async (id: string) => {
    await api.del(`/ai/conversations/${id}`);
    setHistory((prev) => prev.filter((c) => c.id !== id));
    if (id === conversationId) startOver();
  };

  const firstName = userName?.trim().split(/\s+/)[0] ?? '';
  const talking = (explaining && !revealed) || voice.speaking || speaking;
  const mood = robotMood({
    error,
    loading: loading || voice.transcribing,
    listening: voice.listening,
    speaking: talking,
    celebrate,
    warning: !!res && notes.length > 0,
  });
  const tools = pending?.tools ?? [];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_290px]">
      <section className="card flex h-[calc(100dvh-5.5rem)] min-h-[540px] flex-col overflow-hidden short:min-h-0">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4 short:hidden">
          <span className="text-sm font-semibold text-fg">AI CFO</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-fg-muted">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ROBOT_STATE_COLORS[mood], boxShadow: `0 0 8px ${ROBOT_STATE_COLORS[mood]}` }} />
            {ROBOT_STATE_LABELS[mood]}
          </span>
          {companyName && <span className="hidden truncate text-[11px] text-fg-subtle sm:inline">{companyName}</span>}
          <div className="ml-auto flex items-center gap-1.5">
            {speaking && (
              <button onClick={stopSpeaking} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-fg-muted hover:text-fg">
                <VolumeX className="h-3.5 w-3.5 text-brand" /> Ovozni to‘xtatish
              </button>
            )}
            {messages.length > 0 && (
              <button onClick={startOver} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-fg-muted hover:text-fg">
                <MessageSquarePlus className="h-3.5 w-3.5" /> Yangi suhbat
              </button>
            )}
          </div>
        </header>

        {/* the stage: the robot fills it; the panel opens beside it */}
        <div ref={stageRef} className="stage relative min-h-0 flex-1 overflow-hidden">
          {/* the stage's own light: beams that travel behind the robot */}
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            {STAGE_BEAMS.map((b) => (
              <span key={b.cls} className={`beam ${b.cls}`} style={{ '--beam-rgb': b.rgb, '--beam-w': b.w, '--beam-angle': b.angle, '--beam-dur': `${STAGE_BEAM_PERIOD}s`, '--beam-delay': b.delay, '--beam-alpha': b.alpha } as React.CSSProperties} />
            ))}
          </div>
          {/* control-centre frame: a neon line on top, brackets in the corners */}
          <span aria-hidden className="pointer-events-none absolute inset-x-10 top-0 h-px bg-[linear-gradient(90deg,transparent,rgb(168_85_247/0.8),rgb(244_114_182/0.8),transparent)]" />
          <span aria-hidden className="pointer-events-none absolute top-3 left-3 h-4 w-4 rounded-tl-md border-t border-l border-brand/50" />
          <span aria-hidden className="pointer-events-none absolute top-3 right-3 h-4 w-4 rounded-tr-md border-t border-r border-brand/50" />
          <span aria-hidden className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 rounded-bl-md border-b border-l border-brand/50" />
          <span aria-hidden className="pointer-events-none absolute right-3 bottom-3 h-4 w-4 rounded-br-md border-r border-b border-brand/50" />
          <Robot3D
            fill
            eager
            quality="high"
            state={mood}
            anchor={panelOpen ? aside : waiting ? IDLE : LISTENING}
            present={panelOpen ? aside.present : null}
            onClick={shown ? () => setZoomed((z) => !z) : undefined}
            label={`AI CFO yordamchi — ${ROBOT_STATE_LABELS[mood]}`}
            className="absolute inset-0"
          />

          {!messages.length && (
            <div className="pointer-events-none absolute inset-x-0 top-6 flex flex-col items-center px-4 text-center sm:top-5">
              <h2 className="text-lg font-light tracking-tight text-white sm:text-2xl">
                Assalomu alaykum{firstName ? `, ${firstName}` : ''}! <span className="text-white/65">Bugun qanday yordam bera olaman?</span>
              </h2>
            </div>
          )}

          {/* the question, while the robot thinks */}
          {lastQuestion && !shown && (
            <div className="pointer-events-none absolute inset-x-0 top-5 flex flex-col items-center px-3">
              <div className="btn-primary max-w-[92%] rounded-2xl px-3.5 py-2 text-[13px] sm:max-w-[70%]">{lastQuestion.content}</div>
            </div>
          )}

          {loading && !shown && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
              <div className="glass flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-fg-muted">
                <Loader2 className="h-3 w-3 animate-spin text-brand" />
                {tools.length ? `O‘qilmoqda: ${tools.map((t) => t.replace(/_/g, ' ')).join(', ')}` : 'Ma’lumotlar tahlil qilinmoqda…'}
              </div>
            </div>
          )}

          {error && <div className="absolute inset-x-3 bottom-3 mx-auto max-w-md rounded-xl bg-danger-soft px-3 py-2 text-center text-xs text-danger">{error}</div>}

          {shown && zoomed && (
            <button
              onClick={() => setZoomed(false)}
              className="absolute top-3 right-3 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs text-white/85 backdrop-blur-sm hover:bg-black/70"
            >
              <Minimize2 className="h-3.5 w-3.5 text-brand" /> Statistikaga qaytish
            </button>
          )}

          {/* the answer: the whole screen on phones, beside the robot on wide screens; the background is opaque */}
          <div
            ref={panelRef}
            data-ai-panel
            aria-hidden={!panelOpen}
            className={cn(
              'fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface-solid transition-all duration-300 sm:absolute sm:z-auto sm:inset-y-3 sm:right-3 sm:left-auto sm:w-[62%] sm:rounded-3xl sm:border sm:border-border-strong sm:shadow-2xl short:w-[66%]',
              fullscreen && 'sm:inset-3 sm:w-auto',
              panelOpen ? 'translate-x-0 translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0 sm:translate-x-10 sm:translate-y-0',
            )}
          >
            {shown && (
              <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 sm:px-4">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                <span className="truncate text-xs font-semibold text-fg">AI CFO javobi</span>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => setFullscreen((f) => !f)}
                    className="hidden rounded-full p-1.5 text-fg-subtle hover:bg-surface-2 hover:text-fg sm:inline-flex"
                    title={fullscreen ? 'Robotni ko‘rsatish' : 'Javobni to‘liq ekranda ochish'}
                    aria-label={fullscreen ? 'Robotni ko‘rsatish' : 'Javobni to‘liq ekranda ochish'}
                  >
                    {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    onClick={() => setZoomed(true)}
                    className="hidden rounded-full p-1.5 text-fg-subtle hover:bg-surface-2 hover:text-fg sm:inline-flex"
                    title="Robotni kattalashtirish"
                    aria-label="Robotni kattalashtirish"
                  >
                    <Bot className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setZoomed(true)}
                    className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg-muted hover:text-fg sm:hidden"
                    aria-label="Javobni yopish"
                  >
                    <X className="h-3.5 w-3.5" /> Yopish
                  </button>
                </div>
              </div>
            )}
            {shown && (
              <div ref={listRef} data-ai-list onScroll={syncMore} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3 sm:space-y-3 sm:p-4">
                {question && (
                  <div>
                    <div className="text-[11px] text-fg-subtle">Savol</div>
                    <div className="text-sm font-medium text-fg">{question.content}</div>
                  </div>
                )}

                {stats.length > 0 && (
                  <div className={cn('grid grid-cols-2 gap-2', !narrow && (stats.length > 4 ? 'sm:grid-cols-3' : 'sm:grid-cols-4 lg:grid-cols-2'))}>
                    {stats.map((stat, i) => (
                      <StatTile key={stat.key} stat={stat} shown={i < statsStep} />
                    ))}
                  </div>
                )}
                {chart && !narrow && <StatChart chart={chart} shown={statsStep > stats.length} />}

                <div className={cn('rounded-2xl border border-brand/30 bg-brand-soft/25 px-3.5 py-3 transition-opacity duration-300 short:px-3 short:py-2', explaining ? 'opacity-100' : 'opacity-0')}>
                  <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold text-brand">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand" />
                    AI CFO izohi
                    <button
                      onClick={() => (speaking ? stopSpeaking() : void speak(explanation))}
                      className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-normal text-fg-muted hover:bg-surface-2"
                      title="Ovoz chiqarish"
                    >
                      {speaking ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />} {speaking ? 'To‘xtatish' : 'Eshitish'}
                    </button>
                  </div>
                  <p className="text-[13px] leading-5 whitespace-pre-line text-fg sm:text-[14px] sm:leading-6 short:text-[12px] short:leading-4">{explanation}</p>
                </div>

                {chart && narrow && <StatChart chart={chart} shown={explaining} limit={3} />}

                {blocks.map((block, i) => (
                  <BlockCard key={`${shown.id}-${i}`} block={block} shown={i < blocksStep} />
                ))}

                {evidence.length > 0 && (
                  <details className={cn('rounded-xl border border-border px-3 py-2 transition-opacity duration-500', blocksStep > blocks.length ? 'opacity-100' : 'opacity-0')}>
                    <summary className="cursor-pointer text-xs font-medium text-fg-muted">Manbalar ({evidence.length})</summary>
                    <div className="mt-2">
                      <EvidenceTable rows={evidence} />
                    </div>
                  </details>
                )}

                {actions.length > 0 && (
                  <div className={cn('space-y-1.5 transition-opacity duration-500', blocksStep > blocks.length + (evidence.length ? 1 : 0) ? 'opacity-100' : 'opacity-0')}>
                    {actions.map((action, i) => (
                      <ActionLink key={i} action={action} />
                    ))}
                  </div>
                )}

                {notes.length > 0 && (
                  <div className={cn('flex gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[11px] text-warning transition-opacity duration-500', blocksStep >= blocksTotal ? 'opacity-100' : 'opacity-0')}>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{notes.join(' ')}</span>
                  </div>
                )}

                {res?.period && (
                  <div className="text-[10px] text-fg-subtle">
                    {res.period.label} · {dateUz(res.period.from)} — {dateUz(res.period.to)} · {res.mode === 'demo' ? 'hisoblangan tahlil' : res.mode === 'gemini' ? 'Gemini AI javobi' : 'AI model javobi'}
                  </div>
                )}

                {earlier.length > 0 && (
                  <div className="border-t border-border pt-2">
                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Oldingi javoblar</div>
                    <div className="flex flex-wrap gap-1.5">
                      {earlier.map((m) => {
                        const q = questionOf(messages.findIndex((x) => x.id === m.id));
                        return (
                          <button
                            key={m.id}
                            onClick={() => present(m.id, true)}
                            className="max-w-full truncate rounded-full border border-border bg-surface-2/60 px-2.5 py-1 text-[11px] text-fg-muted transition hover:border-border-strong hover:text-fg"
                          >
                            {q?.content ?? 'Javob'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            {shown && blocksTotal > 0 && more && (
              <button
                onClick={() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })}
                className="flex shrink-0 items-center justify-center gap-1.5 border-t border-border bg-surface-2/80 py-1.5 text-[11px] font-medium text-fg-muted hover:text-fg"
              >
                <ChevronDown className="h-3.5 w-3.5 text-brand" /> Batafsil izohlar ({blocksTotal})
              </button>
            )}
          </div>
        </div>

        <footer className="shrink-0 border-t border-border p-2.5 sm:p-3 short:p-2">
          <ChatComposer onSend={handleSend} loading={loading} placeholder="Savolingizni yozing…" onVoice={onVoice} onAnswered={handleAnswered} />
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-fg-subtle short:hidden">
            <span>Mikrofon tugmasi orqali ovozli savol berish mumkin.</span>
            {loading ? (
              <button onClick={stop} className="inline-flex items-center gap-1 text-fg-muted hover:text-danger">
                <Square className="h-3 w-3" /> To‘xtatish
              </button>
            ) : allowance ? (
              <span className="tabular">AI so‘rovlar: {allowance.used} / {allowance.limit}</span>
            ) : null}
          </div>
        </footer>
      </section>

      <aside className="space-y-4">
        <Card className="p-4">
          <button
            onClick={startOver}
            className="btn-primary flex w-full items-center justify-center gap-2 rounded-full px-3 py-2 text-xs font-medium transition"
          >
            <MessageSquarePlus className="h-4 w-4" /> Yangi suhbat
          </button>
          <div className="mt-3 space-y-1">
            <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">Suhbatlar tarixi</div>
            {history.map((c) => (
              <div key={c.id} className="group flex items-start gap-1">
                <button
                  onClick={() => void openConversation(c.id)}
                  className={cn('min-w-0 flex-1 rounded-xl px-2.5 py-2 text-left transition hover:bg-surface-2', c.id === conversationId ? 'bg-brand-soft text-brand' : 'text-fg-muted')}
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
            <li>• Savol yoziladi yoki ovoz bilan aytiladi — robot o‘ylab, chetga suriladi.</li>
            <li>• Statistika paneli robotning yonida ochiladi, so‘ng robot ularni izohlaydi.</li>
            <li>• Tahlil faqat sizning kompaniyangiz yozuvlariga asoslanadi.</li>
            <li>• Korxona, xodimlar, mahsulotlar va hamkorlar haqida ham so‘rash mumkin.</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}
