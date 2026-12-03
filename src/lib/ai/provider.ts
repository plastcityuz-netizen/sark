import type { AiResponse } from './engine';
import { aiProviderStatus } from './engine';

interface ProviderResult {
  answer?: string;
  advice?: string[];
  note?: string;
}

/**
 * Optional LLM enrichment. The provider is called from the server only and
 * receives the *facts already computed from the database*. It is instructed
 * to never invent numbers; the deterministic blocks (FAKT / TAXMIN) and the
 * evidence list are always produced by the local engine.
 */
export async function enrichWithProvider(
  question: string,
  base: AiResponse,
  history: Array<{ role: string; content: string }> = [],
): Promise<ProviderResult> {
  const status = aiProviderStatus();
  if (!status.connected || !status.base) return {};

  const facts = {
    davr: base.period,
    qisqa_javob: base.answer,
    bloklar: base.blocks.map((b) => ({ tur: b.label, sarlavha: b.title, matn: b.text })),
    ko_rsatkichlar: base.metrics,
    dalillar: base.evidence.map((e) => ({ tur: e.type, hujjat: e.ref, sana: e.date, summa: e.amount, izoh: e.description })),
    yetishmayotgan_malumot: base.missingData,
  };

  const system = [
    "Sen — O'zbekiston biznesi uchun AI CFO yordamchisan. Faqat berilgan FAKTLAR asosida javob ber.",
    "Qoidalar:",
    "1) Hech qachon yangi raqam o'ylab chiqma — faqat 'faktlar' obyektidagi summalarni ishlat.",
    "2) FAKT deb faqat bazadagi yozuvlardan olingan ma'lumotni atash mumkin; prognoz yoki taxminni TAXMIN deb belgila.",
    "3) Javob o'zbek tilida (lotin yozuvi), qisqa va aniq bo'lsin: nima bo'ldi, nima sababdan, qancha summa, qanday risk, keyingi qadam.",
    "4) Javobni JSON formatda qaytar: {\"answer\": \"...\", \"advice\": [\"...\", \"...\"]}. advice — 1-3 ta amaliy tavsiya.",
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(`${status.base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY || process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: status.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          ...history.slice(-6).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
          { role: 'user', content: `Savol: ${question}\n\nFaktlar (JSON):\n${JSON.stringify(facts)}` },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { note: `AI provayder javob bermadi (HTTP ${res.status}) — deterministik tahlil ko‘rsatildi.` };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return { note: 'AI provayder bo‘sh javob qaytardi — deterministik tahlil ko‘rsatildi.' };
    const parsed = JSON.parse(content) as { answer?: unknown; advice?: unknown };
    const answer = typeof parsed.answer === 'string' && parsed.answer.trim() ? parsed.answer.trim() : undefined;
    const advice = Array.isArray(parsed.advice) ? parsed.advice.filter((a): a is string => typeof a === 'string').slice(0, 3) : undefined;
    return { answer, advice };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'xatolik';
    return { note: `AI provayderga ulanib bo‘lmadi (${msg}) — deterministik tahlil ko‘rsatildi.` };
  } finally {
    clearTimeout(timer);
  }
}
