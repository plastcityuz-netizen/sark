/**
 * Page-level permission check. The API dispatcher enforces RBAC for every
 * request; server pages use this helper so that opening a module URL directly
 * (without the sidebar entry) is refused as well.
 */
export function canView(info: { permissions: string[] } | null | undefined, anyOf: string | string[]): boolean {
  if (!info) return false;
  const needed = Array.isArray(anyOf) ? anyOf : [anyOf];
  return needed.some((p) => info.permissions.includes(p));
}
