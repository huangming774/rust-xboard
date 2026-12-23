/**
 * Returns true only for authenticated admin `/api/v2/{secure_path}/*` endpoints.
 * Public guest (`/api/v1/guest/*`) and passport (`/api/v1/passport/*`, `/api/v2/passport/*`)
 * endpoints must not receive admin credentials or clear admin login state on 401/403 (e.g. WAF).
 */
export function isAdminProtectedUrl(url: string, baseOrigin?: string): boolean {
  try {
    const origin =
      baseOrigin ?? (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    const pathname = new URL(url, origin).pathname;
    return /^\/api\/v2\/[^/]+\//.test(pathname) && !pathname.startsWith('/api/v2/passport/');
  } catch {
    return false;
  }
}

/**
 * Decides whether a failed HTTP response should clear the stored admin session.
 * - Non-admin URLs (guest config, passport login, static assets) NEVER log out admins.
 * - Protected admin URLs clear session on HTTP 401, or on HTTP 403 returned as JSON
 *   (matching Axum's `AdminUser` extractor), avoiding false logouts on HTML WAF/proxy 403 pages.
 */
export function shouldClearAdminSessionOnResponse(
  url: string,
  status: number,
  contentType: string | null,
  baseOrigin?: string,
): boolean {
  if (!isAdminProtectedUrl(url, baseOrigin)) {
    return false;
  }
  if (status === 401) {
    return true;
  }
  if (status === 403) {
    return (contentType ?? '').toLowerCase().includes('application/json');
  }
  return false;
}
