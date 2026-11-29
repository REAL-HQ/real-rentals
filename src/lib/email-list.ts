/** Alert recipient lists in Settings: validation and dedupe (Dolmar, Nov 29 2026). */
export const EMAIL_OK = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
export function isValidEmail(v: string): boolean {
  return EMAIL_OK.test(v.trim());
}
/** Valid emails only, lowercased, first copy kept. */
export function cleanEmailList(rows: string[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const e = r.trim().toLowerCase();
    if (isValidEmail(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

