/**
 * AI CFO orchestrator.
 *
 * With `GEMINI_API_KEY` set, the question goes to Gemini with a set of
 * read-only tools (function calling). The model decides which figures it
 * needs, the tools read them from the company's own ledger, and the answer is
 * streamed back. Without a key — or when the provider fails or the plan's AI
 * allowance is used up — the deterministic engine (`analyze`) answers instead,
 * so the assistant always works and never invents a number.
 */
import type { DB } from '@/lib/db';
import { todayISO } from '@/lib/core/dates';
import { resolvePeriod } from '@/lib/services/analytics';
import { aiAllowance, recordAiUsage } from '@/lib/services/subscription';
import { ROLE_LABELS } from '@/lib/auth/permissions';
import type { Role } from '@/lib/types';
import { analyze, detectPeriod, type AiResponse } from './engine';
import { enrichWithProvider } from './provider';
import { geminiConfig, streamGenerateContent, type GeminiContent, type GeminiPart } from './gemini';
import { availableTools, runTool, toolContext } from './tools';

export interface CfoToolCall {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
}

export interface CfoResponse extends AiResponse {
  model: string | null;
  toolCalls: CfoToolCall[];
  usage: { tokensIn: number; tokensOut: number };
}

export interface CfoInput {
  db: DB;
  companyId: string;
  companyName: string;
  permissions: string[];
  role: Role;
  question: string;
  history?: Array<{ role: string; content: string }>;
  periodKey?: string;
  /** Called for every text delta as it arrives. */
  onDelta?: (text: string) => void;
  /** Called just before a tool runs. */
  onTool?: (call: CfoToolCall) => void;
  signal?: AbortSignal;
}

const MAX_ROUNDS = 4;

function periodFor(question: string, periodKey?: string) {
  const key = periodKey || detectPeriod(question, 'month');
  const today = todayISO();
  try {
    return resolvePeriod(key, today);
  } catch {
    return resolvePeriod('month', today);
  }
}

function systemInstruction(input: CfoInput, periodLabel: string, toolNames: string[]): string {
  return [
    "Sen — BALANS AI platformasidagi AI CFO yordamchisan. O'zbekiston biznesi uchun moliyaviy maslahatchisan.",
    `Kompaniya: ${input.companyName}. Bugungi sana: ${todayISO()}. Joriy davr: ${periodLabel}. Foydalanuvchi roli: ${ROLE_LABELS[input.role]}.`,
    '',
    'Qoidalar:',
    "1. Barcha raqamlar faqat vositalar (tools) qaytargan ma'lumotlardan olinadi. O'zing raqam o'ylab chiqma va taxmin qilma.",
    "2. Savolga javob berish uchun kerakli vositani chaqir: " + (toolNames.length ? toolNames.join(', ') : 'vositalar mavjud emas') + '.',
    "3. FAKT — bazadagi yozuvdan olingan ma'lumot; TAXMIN — prognoz yoki ehtimol; TAVSIYA — keyingi amaliy qadam. Ularni javobda aniq ajrat.",
    "4. Javob o'zbek tilida (lotin yozuvi), qisqa va aniq: avval 2-4 jumla bilan javob, keyin 1-3 ta tavsiya.",
    "5. Summalarni «1 234 567 so'm» ko'rinishida, foizlarni 1 kasr xonasi bilan yoz. Davrni ko'rsat.",
    "6. Ma'lumot yetishmasa yoki vosita xato qaytarsa, buni ochiq ayt va qaysi ma'lumot kerakligini ko'rsat.",
    "7. Markdown jadval yozma. Qalin (**) va oddiy ro'yxat (-) ishlatish mumkin.",
    "8. Foydalanuvchi savoliga to'g'ridan-to'g'ri javob ber; suhbatni boshlash yoki salomlashish shart emas.",
    "9. Korxona, zavod yoki kompaniya haqidagi savollar (xodimlar, mahsulotlar, manzil, rahbar, bo'limlar, hamkorlar) uchun get_company_profile vositasidan foydalan.",
  ].join('\n');
}

function historyToContents(history: Array<{ role: string; content: string }>): GeminiContent[] {
  const out: GeminiContent[] = [];
  for (const m of history.slice(-8)) {
    const text = (m.content ?? '').trim().slice(0, 2000);
    if (!text) continue;
    const role = m.role === 'assistant' ? 'model' : 'user';
    // the conversation must start with a user turn
    if (!out.length && role === 'model') continue;
    out.push({ role, parts: [{ text }] });
  }
  return out;
}

/** Headline figures and links for the statistics panel, computed from the ledger for the same question. */
function panelFigures(input: CfoInput): Pick<AiResponse, 'stats' | 'chart' | 'actions'> {
  try {
    const a = analyze(input.db, input.companyId, input.question, { periodKey: input.periodKey });
    return { stats: a.stats, chart: a.chart, actions: a.actions };
  } catch {
    return { stats: [], chart: null, actions: [] };
  }
}

async function fallback(input: CfoInput, note?: string): Promise<CfoResponse> {
  const base = analyze(input.db, input.companyId, input.question, { periodKey: input.periodKey });
  const provider = await enrichWithProvider(input.question, base, input.history ?? []);
  const answer = provider.answer ?? base.answer;
  // the deterministic engine has nothing to stream, so the answer is sent in a
  // few chunks to keep the client experience identical for every provider
  if (input.onDelta && answer) {
    const size = 48;
    for (let i = 0; i < answer.length; i += size) {
      if (input.signal?.aborted) break;
      input.onDelta(answer.slice(i, i + size));
    }
  }
  return {
    ...base,
    answer,
    mode: provider.answer ? 'provider' : 'demo',
    providerNote: note ?? provider.note ?? base.providerNote,
    model: provider.answer ? process.env.AI_MODEL || 'gpt-4o-mini' : null,
    toolCalls: [],
    usage: { tokensIn: 0, tokensOut: 0 },
  };
}

/** Answers a question and counts it: every question uses one AI request, computed answers included. */
export async function askCfo(input: CfoInput): Promise<CfoResponse> {
  const response = await answerQuestion(input);
  recordAiUsage(input.db, input.companyId, response.usage.tokensIn, response.usage.tokensOut);
  return response;
}

async function answerQuestion(input: CfoInput): Promise<CfoResponse> {
  const period = periodFor(input.question, input.periodKey);
  const cfg = geminiConfig();
  if (!cfg) return fallback(input);

  const allowance = aiAllowance(input.db, input.companyId);
  if (!allowance.allowed) {
    const note =
      allowance.limit === 0
        ? 'Obuna muddati tugagan — AI CFO hisoblangan tahlil rejimida ishlaydi.'
        : `Tarif bo‘yicha oylik AI limiti tugagan (${allowance.used}/${allowance.limit}). Hisoblangan tahlil ko‘rsatildi.`;
    return fallback(input, note);
  }

  const tools = availableTools(input.permissions);
  const toolCtx = toolContext(input.db, input.companyId, input.permissions);
  const system = systemInstruction(input, `${period.label} (${period.from} — ${period.to})`, tools.map((t) => t.declaration.name));
  const contents: GeminiContent[] = [...historyToContents(input.history ?? []), { role: 'user', parts: [{ text: input.question }] }];

  const toolCalls: CfoToolCall[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let answer = '';
  let model: string | null = null;
  const onText = (delta: string) => {
    answer += delta;
    input.onDelta?.(delta);
  };
  const generationConfig = { temperature: 0.2, maxOutputTokens: 1400 };

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const result = await streamGenerateContent(
        cfg,
        {
          contents,
          systemInstruction: { parts: [{ text: system }] },
          ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => t.declaration) }], toolConfig: { functionCallingConfig: { mode: 'AUTO' as const } } } : {}),
          generationConfig,
        },
        onText,
        { signal: input.signal },
      );
      model = result.model;
      tokensIn += result.usage.promptTokenCount ?? 0;
      tokensOut += result.usage.candidatesTokenCount ?? 0;

      const calls = result.parts.filter((p) => p.functionCall && !p.thought).map((p) => p.functionCall!);
      if (!calls.length) break;

      // the model turn (including thought signatures) must be echoed back unchanged
      contents.push({ role: 'model', parts: result.parts });
      const responses: GeminiPart[] = calls.map((call) => {
        const args = call.args ?? {};
        const outcome = runTool(call.name, toolCtx, args);
        const record: CfoToolCall = { name: call.name, args, ok: outcome.ok };
        toolCalls.push(record);
        input.onTool?.(record);
        return {
          functionResponse: {
            name: call.name,
            response: outcome.ok ? { result: outcome.result } : { error: String((outcome.result as { error?: string }).error ?? 'tool failed') },
            ...(call.id ? { id: call.id } : {}),
          },
        };
      });
      contents.push({ role: 'user', parts: responses });

      if (round === MAX_ROUNDS - 1) {
        // tool budget exhausted: one last turn without tools to write the answer
        const final = await streamGenerateContent(
          cfg,
          { contents: [...contents, { role: 'user', parts: [{ text: 'Yuqoridagi ma’lumotlar asosida yakuniy javobni yoz.' }] }], systemInstruction: { parts: [{ text: system }] }, generationConfig },
          onText,
          { signal: input.signal },
        );
        tokensIn += final.usage.promptTokenCount ?? 0;
        tokensOut += final.usage.candidatesTokenCount ?? 0;
      }
    }
  } catch (err) {
    if (input.signal?.aborted || (err as Error).name === 'AbortError') throw err;
    const message = err instanceof Error ? err.message : 'Gemini xatosi';
    if (!answer.trim()) return fallback(input, `${message} — hisoblangan tahlil ko‘rsatildi.`);
    return {
      intent: 'gemini',
      answer: answer.trim(),
      explanation: answer.trim(),
      blocks: [],
      evidence: [],
      actions: [],
      metrics: {},
      stats: [],
      chart: null,
      missingData: [],
      period: { from: period.from, to: period.to, label: period.label },
      mode: 'gemini',
      providerNote: `Javob to‘liq emas: ${message}`,
      model,
      toolCalls,
      usage: { tokensIn, tokensOut },
    };
  }

  if (!answer.trim()) return fallback(input, 'Gemini bo‘sh javob qaytardi — hisoblangan tahlil ko‘rsatildi.');

  // the model's prose is the explanation; the headline figures and the links come from the ledger
  const panel = panelFigures(input);
  return {
    intent: 'gemini',
    answer: answer.trim(),
    explanation: answer.trim(),
    blocks: [],
    evidence: [],
    actions: panel.actions,
    metrics: {},
    stats: panel.stats,
    chart: panel.chart,
    missingData: [],
    period: { from: period.from, to: period.to, label: period.label },
    mode: 'gemini',
    model,
    toolCalls,
    usage: { tokensIn, tokensOut },
  };
}
