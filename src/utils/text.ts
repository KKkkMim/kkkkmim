/**
 * Locale-independent, Unicode-aware text helpers shared by search, tag
 * filtering and deterministic ordering.
 */

/** Canonical Unicode normal form used for stored and compared text. */
export const TEXT_NORMAL_FORM = 'NFC' as const;

/** Canonicalize text to NFC without changing case. */
export function canonicalText(value: string): string {
  return value.normalize(TEXT_NORMAL_FORM);
}

/**
 * Normalize text for case-insensitive, Unicode-aware matching: NFC-compose
 * first so canonically equivalent inputs (e.g. `e` + combining acute accent
 * versus the precomposed `é`) compare equal, then lowercase and recompose,
 * because lowercasing can introduce decomposed sequences.
 */
export function normalizeForSearch(value: string): string {
  return value.normalize(TEXT_NORMAL_FORM).toLowerCase().normalize(TEXT_NORMAL_FORM);
}

/** Trim, NFC-compose and lowercase a tag for comparison. */
export function normalizeTagText(value: string): string {
  return normalizeForSearch(value.trim());
}

/**
 * Deterministic, locale-independent ordering by UTF-16 code unit. Unlike
 * `localeCompare`, the result never depends on the host locale or ICU data,
 * so sorted output is reproducible across machines.
 */
export function compareStrings(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
