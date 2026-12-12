import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Identifier generator.
 *
 * Normally identifiers are random (`inv_9f3a…`). While the demo dataset is
 * being created they come from a per-prefix counter instead
 * (`inv_demo_00099`): every serverless instance seeds its own copy of the
 * database, and with random identifiers a link such as
 * `/invoices/inv_9f3a…` only resolves on the instance that produced the list.
 * Deterministic identifiers are identical on every instance and survive a cold
 * start, so detail pages open and a refresh keeps the same id.
 */
let seedCounters: Map<string, number> | null = null;

interface IdScope {
  /** Identifiers the next `newId(prefix)` calls must return, in order. */
  forced: Map<string, string[]> | null;
  /** Identifiers `newId` generated, by prefix, in order. */
  captured: Map<string, string[]> | null;
}
const scope = new AsyncLocalStorage<IdScope>();

/** Runs `fn` with deterministic identifiers (`<prefix>_demo_00001`, …). */
export function withSeedIds<T>(fn: () => T): T {
  const previous = seedCounters;
  seedCounters = new Map();
  try {
    return fn();
  } finally {
    seedCounters = previous;
  }
}

export function isSeedId(id: string): boolean {
  return /_demo_\d+$/.test(id);
}

/**
 * Runs `fn` and reports every identifier `newId` generated inside it, by
 * prefix and in order. The demo sandbox records that list with the request, so
 * another instance can replay the request and create the same records under the
 * same identifiers — a link to a record created in the demo then resolves on
 * every instance.
 */
export async function captureIds<T>(fn: () => T): Promise<{ result: Awaited<T>; ids: Record<string, string[]> }> {
  const captured = new Map<string, string[]>();
  const result = await scope.run({ forced: null, captured }, fn);
  return { result, ids: Object.fromEntries(captured) };
}

/** Runs `fn` so that `newId(prefix)` returns the given identifiers, in order; anything beyond them is random. */
export function withForcedIds<T>(ids: Record<string, string[]>, fn: () => T): T {
  const forced = new Map(Object.entries(ids).map(([prefix, list]) => [prefix, [...list]]));
  return scope.run({ forced, captured: scope.getStore()?.captured ?? null }, fn);
}

/** Short, collision-resistant identifier with a readable prefix (e.g. `inv_9f3a…`). */
export function newId(prefix: string): string {
  const store = scope.getStore();
  const forced = store?.forced?.get(prefix)?.shift();
  if (forced) return forced;
  if (seedCounters) {
    const n = (seedCounters.get(prefix) ?? 0) + 1;
    seedCounters.set(prefix, n);
    return `${prefix}_demo_${String(n).padStart(5, '0')}`;
  }
  const id = `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  if (store?.captured) {
    const list = store.captured.get(prefix);
    if (list) list.push(id);
    else store.captured.set(prefix, [id]);
  }
  return id;
}
