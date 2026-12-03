export type ClassValue = string | number | bigint | boolean | null | undefined | Record<string, boolean | null | undefined> | ClassValue[];

/** Tiny class-name joiner: strings, arrays and `{ class: condition }` objects. */
export function cn(...inputs: ClassValue[]): string {
  const out: string[] = [];
  const push = (v: ClassValue): void => {
    if (!v && v !== 0) return;
    if (typeof v === 'string' || typeof v === 'number') {
      const s = String(v).trim();
      if (s) out.push(s);
    } else if (Array.isArray(v)) {
      v.forEach(push);
    } else if (typeof v === 'object') {
      for (const [key, on] of Object.entries(v)) if (on) out.push(key);
    }
  };
  inputs.forEach(push);
  return out.join(' ');
}
