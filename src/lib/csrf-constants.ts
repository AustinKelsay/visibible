export const CSRF_COOKIE_NAME = "visibible_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function readCsrfToken() {
  const prefix = CSRF_COOKIE_NAME + "=";
  return document.cookie.split("; ").find(part => part.startsWith(prefix))?.slice(prefix.length);
}
