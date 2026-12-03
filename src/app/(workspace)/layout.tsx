/** Workspace layout for every top-level module route. */
import { WorkspaceLayout } from '@/components/app/workspace-layout';

export const dynamic = 'force-dynamic';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <WorkspaceLayout>{children}</WorkspaceLayout>;
}
