// Full legal name rules for agreements (Dolmar, t863u).
// Client-safe: no database. The profile keeps one full_name column; a name
// "has a last name" when it has at least two name words. A license reading
// may fill a missing last (and middle) name, but never replaces a name staff
// or the applicant entered: a difference is reported as a mismatch instead.

export type LicenseName = { first: string | null; middle: string | null; last: string | null };

export const ADD_LAST_NAME_LABEL = "Add Last Name";
export const ADD_LAST_NAME_WHY =
  "The agreement must show the renter's full legal name. Add the last name on the profile, or upload a clear license photo so it can be read.";

const NAME_WORD = /^[\p{L}][\p{L}'’.-]*$/u;

function fold(v: string): string {
  return v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’]/g, "'").toLowerCase();
}

/** Name words, with empty strings, emails and digits dropped. */
export function nameWords(full: unknown): string[] {
  const s = String(full ?? "").trim();
  if (!s || s.includes("@")) return [];
  return s.split(/\s+/).filter((w) => NAME_WORD.test(w));
}

/** True when the name has a first and a last name. */
export function hasLastName(full: unknown): boolean {
  const s = String(full ?? "").trim();
  if (!s || s.includes("@") || /\d/.test(s)) return false;
  return nameWords(s).length >= 2;
}

/** "LISETTE" -> "Lisette", "O'NEIL" -> "O'Neil", "SMITH-JONES" -> "Smith-Jones". Mixed case is kept. */
export function titleCaseName(v: string): string {
  const s = v.trim().replace(/\s+/g, " ");
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s'’-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
    .replace(/\bMc(\p{L})/gu, (_m, ch: string) => "Mc" + ch.toUpperCase());
}

function cleanPart(v: unknown, max = 40): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ").replace(/,+$/, "");
  if (!s || s.length > max || /\d|@/.test(s)) return null;
  if (!s.split(" ").every((w) => NAME_WORD.test(w))) return null;
  return titleCaseName(s);
}

/** A license name from a reading (model JSON or a stored row). Null unless first and last are both readable. */
export function cleanLicenseName(parsed: any): LicenseName | null {
  const first = cleanPart(parsed?.first_name ?? parsed?.name_first);
  const middle = cleanPart(parsed?.middle_name ?? parsed?.name_middle);
  const last = cleanPart(parsed?.last_name ?? parsed?.name_last);
  if (!first || !last) return null;
  return { first, middle, last };
}

/** "First Middle Last" as printed on the license. */
export function licenseFullName(n: LicenseName): string {
  return [n.first, n.middle, n.last].filter(Boolean).join(" ");
}

export type NamePlan =
  | { kind: "fill"; value: string }
  | { kind: "same" }
  | { kind: "conflict"; on_file: string; read: string }
  | { kind: "none" };

/**
 * What a license name may do to the profile name.
 * - empty profile: fill the license name;
 * - first name only: fill when it matches the license first name (the
 *   profile spelling is kept), otherwise a mismatch for staff;
 * - first and last on file: never changed; a different first or last name is
 *   a mismatch for staff.
 */
export function planNameFill(profileFullName: unknown, lic: LicenseName | null): NamePlan {
  if (!lic?.first || !lic.last) return { kind: "none" };
  const read = licenseFullName(lic);
  const words = nameWords(profileFullName);
  const raw = String(profileFullName ?? "").trim();
  if (!raw || (!words.length && raw.includes("@")) || !words.length) return { kind: "fill", value: read };
  const licFirst = fold(lic.first).split(" ");
  const licLast = fold(lic.last).split(" ");
  if (!hasLastName(raw)) {
    const only = fold(words[0]);
    if (only === licFirst[0]) {
      const first = words[0] === words[0].toLowerCase() ? titleCaseName(words[0]) : words[0];
      return { kind: "fill", value: [first, ...lic.first.split(" ").slice(1), lic.middle, lic.last].filter(Boolean).join(" ") };
    }
    return { kind: "conflict", on_file: raw, read };
  }
  const firstOk = fold(words[0]) === licFirst[0];
  const lastOk = fold(words[words.length - 1]) === licLast[licLast.length - 1] || fold(words.slice(1).join(" ")).includes(fold(lic.last));
  return firstOk && lastOk ? { kind: "same" } : { kind: "conflict", on_file: raw, read };
}

/**
 * The name an agreement prints: the profile name when it has a last name;
 * otherwise the license fill when it is safe; otherwise null (block, Add Last Name).
 */
export function resolveAgreementName(profileFullName: unknown, lic: LicenseName | null): { name: string | null; from: "profile" | "license" | null } {
  const raw = String(profileFullName ?? "").trim().replace(/\s+/g, " ");
  if (hasLastName(raw)) return { name: raw, from: "profile" };
  const plan = planNameFill(raw, lic);
  if (plan.kind === "fill" && hasLastName(plan.value)) return { name: plan.value, from: "license" };
  return { name: null, from: null };
}

/**
 * Whether a reviewed name may replace the profile name: only when the profile
 * has no last name and the new name keeps the profile's first name.
 */
export function extendsProfileName(profileFullName: unknown, next: unknown): boolean {
  if (!hasLastName(next)) return false;
  const raw = String(profileFullName ?? "").trim();
  if (hasLastName(raw)) return false;
  const words = nameWords(raw);
  if (!words.length) return true;
  return fold(nameWords(next)[0] ?? "") === fold(words[0]);
}

/** "  lisette " + " ponce" -> "lisette ponce": the combined name the apply forms store in full_name. */
export function joinName(first: unknown, last: unknown): string {
  return [first, last].map((v) => String(v ?? "").trim().replace(/\s+/g, " ")).filter(Boolean).join(" ");
}

/** Apply form check for one name box: required, letters only (spaces, hyphens, apostrophes and periods allowed). */
export function nameFieldError(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "Required";
  if (s.length > 60 || /\d|@/.test(s) || !s.split(" ").every((w) => NAME_WORD.test(w))) return "Letters Only";
  return null;
}

/** A stored full name split for the apply forms: first word, then the rest. */
export function splitFullName(full: unknown): { first: string; last: string } {
  const words = String(full ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: words[0] ?? "", last: words.slice(1).join(" ") };
}
