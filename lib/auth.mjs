// Bearer authentication and tenant mapping.
// Runtime-neutral: no Node or Worker specific imports, so the same module runs in
// server.mjs (node:http) and hosting/worker.mjs (Cloudflare Worker).

const encoder = new TextEncoder();

export const DEFAULT_TENANT = "default";
export const TENANT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const MIN_KEY_LENGTH = 16;

// Compare two strings without leaking their contents through timing.
function constantTimeEqual(left, right) {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function addTenant(tenants, key, tenant, source) {
  if (typeof key !== "string" || key.trim().length < MIN_KEY_LENGTH) {
    throw new Error(`${source}: every API key must be at least ${MIN_KEY_LENGTH} characters.`);
  }
  const name = String(tenant || DEFAULT_TENANT).trim();
  if (!TENANT_PATTERN.test(name)) {
    throw new Error(`${source}: tenant "${name}" must match ${TENANT_PATTERN}.`);
  }
  for (const existing of tenants.values()) {
    if (existing === name) throw new Error(`${source}: tenant "${name}" is mapped from more than one key.`);
  }
  tenants.set(key.trim(), name);
}

/**
 * Build the key -> tenant map from the environment.
 *
 * API_KEY           single key, tenant from API_KEY_TENANT (default "default")
 * API_KEYS          JSON object of {"<key>": "<tenant>"} for several callers
 */
export function parseTenants(env = {}) {
  const tenants = new Map();
  if (env.API_KEY) addTenant(tenants, env.API_KEY, env.API_KEY_TENANT, "API_KEY");
  if (env.API_KEYS) {
    let parsed;
    try {
      parsed = JSON.parse(env.API_KEYS);
    } catch {
      throw new Error('API_KEYS must be JSON shaped like {"<key>": "<tenant>"}.');
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error('API_KEYS must be a JSON object shaped like {"<key>": "<tenant>"}.');
    }
    for (const [key, tenant] of Object.entries(parsed)) addTenant(tenants, key, tenant, "API_KEYS");
  }
  return tenants;
}

/** Read the bearer token out of an Authorization header value. */
export function bearerToken(headerValue) {
  const match = /^Bearer\s+(\S+)$/i.exec(String(headerValue || "").trim());
  return match ? match[1] : null;
}

/** Resolve the tenant for a request, or null when the caller presented no valid key. */
export function tenantFor(headerValue, tenants) {
  const token = bearerToken(headerValue);
  if (!token || tenants.size === 0) return null;
  let found = null;
  for (const [key, tenant] of tenants) {
    if (constantTimeEqual(token, key) && found === null) found = tenant;
  }
  return found;
}

export function publicMode(env = {}) {
  return ["1", "true", "yes"].includes(String(env.PUBLIC_MODE || "").toLowerCase());
}

/**
 * How execution is gated.
 *   "key"    at least one key is configured; callers must present it
 *   "closed" no key but PUBLIC_MODE is on; execution is refused
 *   "open"   no key and no public mode: local development only
 */
export function authMode(env, tenants) {
  if (tenants.size > 0) return "key";
  return publicMode(env) ? "closed" : "open";
}
