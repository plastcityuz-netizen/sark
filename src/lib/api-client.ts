/**
 * Browser-side API client. Every call goes through the dispatcher in
 * `src/lib/api/http.ts`; errors are thrown as `ApiError` with the server's
 * Uzbek message so forms can show it directly.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Mutations are sent one after another. In the demo every accepted change is
 * appended to the sandbox cookie, and two changes sent at the same time would
 * each answer with a cookie that lacks the other one.
 */
let mutations: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const result = mutations.then(run, run);
  mutations = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return inTurn(() => send<T>(path, init));
  return send<T>(path, init);
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  const text = await res.text();
  let json: { data?: T; error?: { code?: string; message?: string; details?: unknown } } = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // non-JSON response (file download, proxy error)
  }
  if (!res.ok || json.error) {
    throw new ApiError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? `So‘rov xatosi (${res.status})`, json.error?.details);
  }
  return json.data as T;
}

export const api = {
  /** Generic call used by action buttons and forms. */
  request: <T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> =>
    request<T>(`/api${path}`, { method, body: JSON.stringify(body ?? {}) }),
  get: <T>(path: string, params?: Record<string, string | number | boolean | null | undefined>): Promise<T> => {
    const qs = params
      ? Object.entries(params)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
      : '';
    return request<T>(`/api${path}${qs ? `?${qs}` : ''}`);
  },
  post: <T>(path: string, body?: unknown): Promise<T> => request<T>(`/api${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown): Promise<T> => request<T>(`/api${path}`, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown): Promise<T> => request<T>(`/api${path}`, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  del: <T>(path: string): Promise<T> => request<T>(`/api${path}`, { method: 'DELETE' }),
};

/** Builds a download URL for an export (Excel / PDF / CSV). */
export function exportUrl(name: string, format: 'xlsx' | 'pdf' | 'csv', params: Record<string, string | undefined> = {}): string {
  const qs = new URLSearchParams({ format });
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return `/api/export/${name}?${qs.toString()}`;
}
