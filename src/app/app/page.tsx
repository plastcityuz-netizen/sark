/**
 * `/app` — application entry point. Renders the full dashboard (not a redirect),
 * so the address stays `/app` while showing the complete BALANS AI workspace.
 */
import DashboardPage from '@/app/(workspace)/dashboard/page';

export const dynamic = 'force-dynamic';

export default function AppEntryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <DashboardPage searchParams={searchParams} />;
}
