/**
 * AI CFO — full chat page with conversation history, suggested questions,
 * text and voice input.
 */
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { aiProviderStatus, SUGGESTED_QUESTIONS } from '@/lib/ai/engine';
import { AiWorkspace } from '@/components/app/ai-workspace';
import { PageHeader, Badge } from '@/components/ui/primitives';

export const dynamic = 'force-dynamic';

export default async function AiPage() {
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['ai.use'])) return <AccessDenied permission="ai.use" />;
  const db = getDb();
  const conversations = db
    .prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE company_id=? AND user_id=? ORDER BY updated_at DESC LIMIT 20')
    .all(info.company.id, info.user.id) as Array<{ id: string; title: string; created_at: string; updated_at: string }>;
  const provider = aiProviderStatus();

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI CFO"
        subtitle="Kompaniya ma’lumotlari asosida tahlil, izoh va tavsiyalar — har bir javob hisobotlarga havola qiladi."
        badge={provider.connected ? <Badge tone="success">AI model ulangan</Badge> : <Badge tone="info">Hisoblangan tahlil</Badge>}
      />
      <AiWorkspace suggestions={SUGGESTED_QUESTIONS} conversations={conversations} />
    </div>
  );
}
