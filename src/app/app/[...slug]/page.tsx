/**
 * Legacy `/app/**` URLs → canonical top-level routes (308 permanent redirect).
 * Keeps every link that was shared before the routes moved working.
 */
import { permanentRedirect } from 'next/navigation';

const RENAMED: Record<string, string> = { ai: 'ai-cfo', production: 'manufacturing' };

export default async function LegacyAppRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const path = '/' + slug.map((s) => RENAMED[s] ?? s).join('/');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
    else if (v !== undefined) qs.set(k, v);
  }
  const query = qs.toString();
  permanentRedirect(query ? `${path}?${query}` : path);
}
