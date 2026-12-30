const PII_RULES: Array<[RegExp, string]> = [
  [/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]'],
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]'],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_PAN]'],
  // Match 13-19 digit cards BEFORE 12-digit Aadhaar so 16-digit cards cannot leak their trailing 4 digits.
  [/\b\d(?:[ -]?\d){12,18}\b/g, '[REDACTED_CARD]'],
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_AADHAAR]'],
  [/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[REDACTED_PHONE]'],
];

/**
 * Local client-side PII scrubber run before optional compilation.
 * Single source of truth shared between the browser UI and Node.js unit tests.
 */
export function redactPiiText(raw: string): { redacted: string; count: number } {
  let count = 0;
  let out = raw;
  for (const [rx, replacement] of PII_RULES) {
    out = out.replace(rx, () => {
      count++;
      return replacement;
    });
  }
  return { redacted: out, count };
}
