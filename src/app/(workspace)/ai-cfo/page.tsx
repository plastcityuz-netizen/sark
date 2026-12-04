/**
 * AI CFO — the robot's stage: ask a question by text or voice, watch the
 * statistics appear beside the robot and hear it explain them.
 */
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { SUGGESTED_QUESTIONS } from '@/lib/ai/engine';
import { aiAllowance } from '@/lib/services/subscription';
import { AiWorkspace } from '@/components/app/ai-workspace';

export const dynamic = 'force-dynamic';

export default async function AiPage() {
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['ai.use'])) return <AccessDenied permission="ai.use" />;
  const db = getDb();
  const conversations = db
    .prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE company_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 20')
    .all(info.company.id, info.user.id) as Array<{ id: string; title: string; created_at: string; updated_at: string }>;
  const allowance = aiAllowance(db, info.company.id);

  return <AiWorkspace suggestions={SUGGESTED_QUESTIONS} conversations={conversations} allowance={allowance} userName={info.user.fullName} companyName={info.company.name} />;
}
