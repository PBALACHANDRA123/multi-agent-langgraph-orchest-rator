// Request identifiers, response headers and structured logging shared by both runtimes.

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** Keep a sane inbound request id, otherwise mint one. */
export function requestId(inbound) {
  const value = typeof inbound === "string" ? inbound.trim() : "";
  if (REQUEST_ID_PATTERN.test(value)) return value;
  return globalThis.crypto.randomUUID();
}

export const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "Cache-Control": "no-store"
});

/** Structured JSON log line. Never pass request bodies or credentials through here. */
export function logEvent(level, event, fields = {}) {
  const line = { ts: new Date().toISOString(), level, event, ...fields };
  const write = level === "error" || level === "warn" ? console.error : console.log;
  write(JSON.stringify(line));
}
