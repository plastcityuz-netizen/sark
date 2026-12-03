/**
 * Conversation persistence for the AI CFO (best-effort: a logging failure
 * never breaks an answer).
 */
import type { DB } from '@/lib/db';
import { newId } from '@/lib/core/ids';
import { nowISO } from '@/lib/core/dates';

export interface ExchangeInput {
  companyId: string;
  userId: string;
  conversationId?: string;
  question: string;
  answer: string;
  isVoice?: boolean;
  meta?: Record<string, unknown>;
}

/** Stores the question and the answer, creating the conversation when needed. Returns its id. */
export function persistExchange(db: DB, input: ExchangeInput): string | undefined {
  try {
    const now = nowISO();
    let conversationId = input.conversationId;
    if (conversationId) {
      const res = db
        .prepare('UPDATE ai_conversations SET updated_at=? WHERE id=? AND company_id=? AND user_id=?')
        .run(now, conversationId, input.companyId, input.userId);
      if (res.changes === 0) conversationId = undefined;
    }
    if (!conversationId) {
      conversationId = newId('aic');
      db.prepare('INSERT INTO ai_conversations (id, company_id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        conversationId, input.companyId, input.userId, input.question.slice(0, 80), now, now,
      );
    }
    const insert = db.prepare('INSERT INTO ai_messages (id, conversation_id, role, content, meta, is_voice, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    insert.run(newId('aim'), conversationId, 'user', input.question, null, input.isVoice ? 1 : 0, now);
    insert.run(newId('aim'), conversationId, 'assistant', input.answer, JSON.stringify(input.meta ?? {}), 0, now);
    return conversationId;
  } catch (err) {
    console.error('[ai] conversation log failed', err);
    return input.conversationId;
  }
}

/** Last messages of a conversation, oldest first, ready to be sent as history. */
export function conversationHistory(db: DB, companyId: string, userId: string, conversationId: string | undefined, limit = 8): Array<{ role: string; content: string }> {
  if (!conversationId) return [];
  try {
    const rows = db
      .prepare(
        `SELECT m.role, m.content FROM ai_messages m
         JOIN ai_conversations c ON c.id = m.conversation_id
         WHERE m.conversation_id=? AND c.company_id=? AND c.user_id=?
         ORDER BY m.created_at DESC LIMIT ?`,
      )
      .all(conversationId, companyId, userId, limit) as Array<{ role: string; content: string }>;
    return rows.reverse();
  } catch {
    return [];
  }
}
