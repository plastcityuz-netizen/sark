import type { Metadata } from 'next';
import { TradeWorkspace } from '@/components/app/trade-workspace';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sotuv' };

export default function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <TradeWorkspace type="sales" searchParams={searchParams} />;
}
