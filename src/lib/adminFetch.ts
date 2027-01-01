// Keeps the active Admin Panel Bearer token strictly in JavaScript memory
// (never persisted to localStorage or sessionStorage).
let memoryAdminToken: string | null = null;

export function setAdminToken(token: string | null): void {
  memoryAdminToken = token && token.trim() ? token.trim() : null;
}

export function getAdminToken(): string | null {
  return memoryAdminToken;
}

/**
 * Performs a fetch request with the in-memory Admin Panel Bearer token attached
 * to same-origin `/api/*` requests (excluding `/api/panel/*`, which manage their own auth).
 * Never mutates `window.fetch` so it works safely in strict/sandboxed environments.
 */
export function adminFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = memoryAdminToken;
  if (!token) {
    return window.fetch(input, init);
  }

  let rawUrl = '';
  if (typeof input === 'string') {
    rawUrl = input;
  } else if (input instanceof URL) {
    rawUrl = input.toString();
  } else if (typeof Request !== 'undefined' && input instanceof Request) {
    rawUrl = input.url;
  }

  let isSameOriginDashboardApi = false;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    isSameOriginDashboardApi =
      parsed.origin === window.location.origin &&
      parsed.pathname.startsWith('/api/') &&
      !parsed.pathname.startsWith('/api/panel/');
  } catch {
    isSameOriginDashboardApi = rawUrl.startsWith('/api/') && !rawUrl.startsWith('/api/panel/');
  }

  if (!isSameOriginDashboardApi) {
    return window.fetch(input, init);
  }

  const headers = new Headers(
    init?.headers ?? (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
  );
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return window.fetch(input, {
    ...init,
    headers,
  });
}
