// Redaction for anything that may be logged. It errs towards removing too much.
// Pattern matching cannot recognise every secret, so callers must still not
// hand it credentials or raw payloads.
export type Env = Record<string, string | undefined>;

export const REDACTED = "[REDACTED]";
export const OMITTED = "[OMITTED]";

const MAX_TEXT = 20_000;
const MAX_DEPTH = 8;

const SENSITIVE_KEY =
  /token|secret|passw|pwd|authorization|cookie|private.?key|api.?key|credential|payload|body|headers|signature|otp|aadhaar|^env$/i;
const SECRET_ENV_NAME = /token|secret|key|passw|pwd|credential|cookie|private|auth/i;

const PATTERNS: Array<[RegExp, string]> = [
  // An unterminated block is removed to the end of the text.
  [/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, REDACTED],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, `$1${REDACTED}@`],
  [
    /((?:token|secret|password|passwd|pwd|api[_-]?key|private[_-]?key|credential|cookie)[A-Za-z0-9_.-]{0,40}["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;"'}[\]]+)/gi,
    `$1${REDACTED}`,
  ],
  // Aadhaar-shaped numbers are restricted identifiers in this repository.
  [/\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, REDACTED],
];

export function redactText(text: string, env: Env = {}): string {
  if (text.length > MAX_TEXT) return OMITTED;
  let out = text;
  const secrets = Object.entries(env)
    .filter(([name, value]) => SECRET_ENV_NAME.test(name) && (value?.length ?? 0) >= 6)
    .map(([, value]) => value as string)
    .sort((a, b) => b.length - a.length);
  for (const secret of secrets) out = out.replaceAll(secret, REDACTED);
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export const isSensitiveKey = (key: string): boolean => SENSITIVE_KEY.test(key);

export function redactValue(value: unknown, env: Env = {}, seen = new Set<object>(), depth = 0): unknown {
  if (typeof value === "string") return redactText(value, env);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "object" || depth >= MAX_DEPTH || seen.has(value)) return OMITTED;
  seen.add(value);
  const next = (item: unknown): unknown => redactValue(item, env, seen, depth + 1);
  const result = Array.isArray(value)
    ? value.map(next)
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          redactText(key, env),
          isSensitiveKey(key) ? REDACTED : next(item),
        ]),
      );
  seen.delete(value);
  return result;
}
