// Guest credit recovery depends on the session cookie. Its idle window cannot exceed the 90-day record lifetime.
function bounded(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  if (!raw?.trim()) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`${name} must be an integer between ${min} and ${max}. Received: "${raw}".`);
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}. Received: ${value}.`);
  return value;
}

export function sessionTimeouts() {
  const idleMinutes = bounded("SESSION_IDLE_TIMEOUT_MINUTES", 60 * 1440, 5, 90 * 1440);
  const absoluteHours = bounded("SESSION_ABSOLUTE_TIMEOUT_HOURS", 365 * 24, 4, 365 * 24);
  if (absoluteHours * 60 <= idleMinutes) {
    throw new Error(
      "SESSION_ABSOLUTE_TIMEOUT_HOURS must be greater than SESSION_IDLE_TIMEOUT_MINUTES " +
      `(received absolute=${absoluteHours}h, idle=${idleMinutes}m).`);
  }
  return { idleSeconds: idleMinutes * 60, absoluteSeconds: absoluteHours * 3600 };
}
