import { sessionTimeouts } from "./session-timeouts";

function isBuildPhase() { return process.env.NEXT_PHASE === "phase-production-build"; }

// Cache only successful validation, matching the lifetime of the server process.
function checkSecret(name: string, enabledBy?: string, condition = "") {
  let validated = false;
  return () => {
    if (validated || isBuildPhase()) return;
    if (!enabledBy || process.env[enabledBy]) {
      const secret = process.env[name];
      if (!secret) {
        throw new Error(`${name} environment variable is required${condition}. Generate one with: openssl rand -base64 32`);
      }
      if (secret.length < 32) {
        throw new Error(`${name} must be at least 32 characters (got ${secret.length}). Generate a secure secret with: openssl rand -base64 32`);
      }
    }
    validated = true;
  };
}

export const validateSessionSecret = checkSecret("SESSION_SECRET");
export const validateIpHashSecret = checkSecret("IP_HASH_SECRET");
export const validateConvexSecret = checkSecret("CONVEX_SERVER_SECRET", "NEXT_PUBLIC_CONVEX_URL", " when Convex is enabled");
export const validateAdminSecret = checkSecret("ADMIN_PASSWORD_SECRET", "ADMIN_PASSWORD", " when ADMIN_PASSWORD is set");
let timeoutsChecked = false;
export function validateSessionTimeoutConfig() {
  if (timeoutsChecked || isBuildPhase()) return;
  sessionTimeouts();
  timeoutsChecked = true;
}

let proxyConfigValidated = false;
const ALLOW_UNTRUSTED_PROXY_OVERRIDE_ENV = "ALLOW_UNTRUSTED_PROXY_IN_PRODUCTION";

export function validateProxyConfig(): void {
  if (proxyConfigValidated || isBuildPhase()) return;
  proxyConfigValidated = true;
  const trustPlatform = process.env.TRUST_PROXY_PLATFORM;
  const trustedIps = process.env.TRUSTED_PROXY_IPS || "";
  const isVercel = process.env.VERCEL === "1";
  const isProduction = process.env.NODE_ENV === "production";
  const allowUntrustedProxyOverride = process.env[ALLOW_UNTRUSTED_PROXY_OVERRIDE_ENV] === "true";
  if (trustPlatform && trustPlatform !== "vercel") {
    const message = `[Security Warning] Unsupported TRUST_PROXY_PLATFORM="${trustPlatform}". ` + 'Supported values: "vercel".';
    if (isProduction) throw new Error(`${message} Remove TRUST_PROXY_PLATFORM or configure TRUSTED_PROXY_IPS explicitly.`);
    console.warn(message);
  }
  if (trustPlatform === "vercel" && !isVercel) {
    const message =
      "[Security Warning] TRUST_PROXY_PLATFORM=vercel is set but VERCEL=1 is not detected. " +
      "Proxy headers will NOT be trusted. If deployed elsewhere, remove TRUST_PROXY_PLATFORM or set TRUSTED_PROXY_IPS.";
    if (isProduction) throw new Error(`${message} This is a production startup blocker.`);
    console.warn(message);
  }
  // SECURITY: Check for overly permissive CIDR ranges that allow IP spoofing
  const dangerousPatterns = [
    { pattern: /^0\.0\.0\.0\/0$/, desc: "0.0.0.0/0 (all IPv4)" }, { pattern: /^::\/0$/, desc: "::/0 (all IPv6)" },
    { pattern: /^0\.0\.0\.0\/[0-7]$/, desc: "very broad IPv4 CIDR (>/7)" },
    { pattern: /^10\.0\.0\.0\/[0-7]$/, desc: "overly broad private range" },
    { pattern: /^192\.168\.0\.0\/[0-9]$/, desc: "overly broad private range" },
  ];
  if (trustedIps) {
    const entries = trustedIps.split(/[,\s]+/).filter(Boolean);
    for (const entry of entries) {
      for (const { pattern, desc } of dangerousPatterns) {
        if (pattern.test(entry)) {
          // SECURITY: In production, dangerous proxy configs are FATAL
          // This prevents IP spoofing attacks that bypass rate limits and session binding
          if (isProduction) {
            throw new Error(
              `CRITICAL SECURITY MISCONFIGURATION: TRUSTED_PROXY_IPS contains ${desc}: "${entry}". ` +
                "This allows IP spoofing attacks that bypass rate limiting and session IP binding. " +
                "Remove this entry and use specific proxy IPs or narrow CIDR ranges.");
          } else {
            console.warn(
              `[Security Warning] TRUSTED_PROXY_IPS contains ${desc}: "${entry}". ` +
                "This allows IP spoofing from a wide range of addresses. " +
                "Use specific proxy IPs or narrow CIDR ranges in production.");
          }
        }
      }
    }
  }
  // In production, fail fast if no proxy trust is configured unless explicit override is set.
  if (isProduction && !trustPlatform && !trustedIps) {
    if (allowUntrustedProxyOverride) {
      console.warn(
        `[Security Warning] No proxy trust configured in production, but ${ALLOW_UNTRUSTED_PROXY_OVERRIDE_ENV}=true is set. ` +
          "IP-based controls may degrade. See llm/workflow/PROXY_CONFIGURATION.md");
    } else {
      throw new Error(
        "CRITICAL SECURITY MISCONFIGURATION: No proxy trust configured in production. " +
          "Set TRUST_PROXY_PLATFORM=vercel or configure TRUSTED_PROXY_IPS. " +
          `If you must temporarily bypass this check, set ${ALLOW_UNTRUSTED_PROXY_OVERRIDE_ENV}=true (not recommended).`);
    }
  }
}

export function validateSecurityEnv(): void {
  validateSessionSecret();
  validateIpHashSecret();
  validateSessionTimeoutConfig();
  validateConvexSecret();
  validateAdminSecret();
  validateProxyConfig();
}
