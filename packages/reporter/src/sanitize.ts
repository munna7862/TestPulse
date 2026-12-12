import { stripVTControlCharacters } from "node:util";

/** Strips ANSI codes and NUL, then cuts to `limit` UTF-8 bytes without splitting a character. */
export function clean(value: string, limit: number): string {
  const text = stripVTControlCharacters(value).replaceAll("\0", "").slice(0, limit).toWellFormed();
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return text;
  let end = limit;
  while (((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

export const REDACTED = "[REDACTED]";

/** Common credential shapes in error output, each with what replaces a match. */
const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g, REDACTED], // GitHub tokens
  [/\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g, REDACTED], // GitHub fine-grained tokens
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, REDACTED], // GitLab personal tokens
  [/\bnpm_[A-Za-z0-9]{36}\b/g, REDACTED], // npm tokens
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED], // Slack tokens
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED], // AWS access key IDs
  [/\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g, REDACTED], // Stripe keys
  [/\btp_live_[A-Za-z0-9_-]{16,}/g, REDACTED], // TestPulse ingestion keys
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED], // JWTs
  [/\b(Bearer|Basic) +[A-Za-z0-9._~+/=-]{16,}/gi, `$1 ${REDACTED}`], // Authorization header values
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${REDACTED}@`], // Passwords in URLs
];

/** Replaces common secret patterns. Run it before `clean`, so a cut can never leave part of a secret behind. */
export function redactSecrets(value: string): string {
  return SECRET_PATTERNS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}
