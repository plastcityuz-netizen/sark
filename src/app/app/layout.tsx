/** `/app` — the application entry point; renders the same shell as the workspace routes. */
import { WorkspaceLayout } from '@/components/app/workspace-layout';

export const dynamic = 'force-dynamic';

export default function AppEntryLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceLayout>{children}</WorkspaceLayout>;
}
