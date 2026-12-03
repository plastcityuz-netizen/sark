import { randomUUID } from 'node:crypto';

/** Short, collision-resistant identifier with a readable prefix (e.g. `inv_9f3a…`). */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}
