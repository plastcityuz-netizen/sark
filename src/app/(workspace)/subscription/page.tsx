/** Subscription — current plan, usage, tariffs, promo code and payments. */
import type { Metadata } from 'next';
import { getDb } from '@/lib/db';
import { getSessionInfo } from '@/lib/auth/session';
import { canView } from '@/lib/auth/can';
import { AccessDenied } from '@/components/app/access-denied';
import { getSubscription, listPayments, listPlans, paymentConfig } from '@/lib/services/subscription';
import { LAUNCH_PROMO } from '@/lib/subscription-plans';
import { PageHeader } from '@/components/ui/primitives';
import { SubscriptionClient } from '@/components/app/subscription-client';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Obuna' };

export default async function SubscriptionPage() {
  const info = await getSessionInfo();
  if (!info) return null;
  if (!canView(info, ['subscription.view'])) return <AccessDenied permission="subscription.view" />;
  const db = getDb();
  const companyId = info.company.id;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Obuna va to‘lovlar"
        subtitle="Joriy tarif, foydalanish limitlari, promo-kodlar va to‘lovlar tarixi"
      />
      <SubscriptionClient
        subscription={getSubscription(db, companyId)}
        plans={listPlans(db)}
        providers={paymentConfig()}
        launchPromo={LAUNCH_PROMO}
        payments={listPayments(db, companyId, 30)}
        canManage={info.permissions.includes('subscription.manage')}
      />
    </div>
  );
}
