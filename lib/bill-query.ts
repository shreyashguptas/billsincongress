/**
 * Recognising a bill reference typed into the search box.
 *
 * The search box feeds the title index, and a bill number appears in no bill's
 * title — so "HR 7540" could never match anything no matter how good the search
 * got. People type them in every format: "H.R. 6662", "h.r 7865", "Hb 2611",
 * "Hr88", "S.935", "h. con. res. 113", and bare numbers like "9244". Each has
 * an exact indexed lookup waiting for it.
 *
 * Pure module (no imports) so it can carry unit tests and run unchanged on the
 * server render and in the browser.
 */

/**
 * Longest text the public bills queries accept as a title search.
 *
 * Mirrors `MAX_TEXT_FILTER_LENGTH` in `convex/bills.ts`, which throws on
 * anything longer — and applies the same cap to every other text filter, so
 * `clampFilterText` uses it for all of them. Clamping cuts text without telling
 * the reader, so the search inputs also cap themselves at this length and the
 * home-page suggestions stop searching past it.
 * `lib/bills/filter-registry.test.ts` fails if the two drift.
 */
export const MAX_SEARCH_TEXT_LENGTH = 120;

/**
 * Most sponsors one bills query accepts. Mirrors `MAX_SPONSOR_FILTERS` in
 * `convex/bills.ts`, which throws past it.
 */
export const MAX_SPONSOR_FILTERS = 10;

/**
 * Cut a filter value to what `bills.list` accepts.
 *
 * The search inputs cap what can be typed, but a URL is not typed: a pasted or
 * hand-edited `/bills?title=…` past 120 characters reached Convex, which
 * rejects it, and the page showed a bare "Server Error". A cut search simply
 * matches what its first 120 characters match. Never splits a surrogate pair.
 */
export function clampFilterText(value: string): string {
  if (value.length <= MAX_SEARCH_TEXT_LENGTH) return value;
  const end = MAX_SEARCH_TEXT_LENGTH;
  const last = value.charCodeAt(end - 1);
  return value.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end);
}

/** `clampFilterText` for a multi-value filter, also capped in count. */
export function clampFilterList(values: string[]): string[] {
  return values.slice(0, MAX_SPONSOR_FILTERS).map(clampFilterText);
}

/**
 * Acronyms readers search for that appear in no bill title. "NDAA" is the
 * clearest case: the bill is titled "National Defense Authorization Act for
 * Fiscal Year 2027" and those letters occur nowhere in it. Expansion happens at
 * query time, so this is a curated list rather than a derived field.
 *
 * ADMISSION RULE, and it is not optional: an acronym belongs here only if the
 * acronym alone currently returns *zero* bills while its expansion returns some.
 * Expansion replaces the query, so adding one that already works destroys
 * results — measured against production, CHIP went 20 results to 0, IRA 95 to 1,
 * SNAP 49 to 4. Check every candidate both ways before adding it.
 *
 * Consequently absent: acronyms that appear in titles verbatim (CHIPS, CARES,
 * DREAM, SAVE, SNAP, IRA, CRA, ACA, ADA), ones whose expansion finds nothing
 * (HIPAA, NAFTA), and ESA/SSA, whose bare forms return incidental substring
 * hits so the benefit is a judgement call rather than a measurement.
 */
const ACRONYM_EXPANSIONS: Readonly<Record<string, string>> = {
  ndaa: 'national defense authorization act', // 0 -> 14
  kosa: 'kids online safety act', //             0 -> 2
  flsa: 'fair labor standards act', //           0 -> 4
  vawa: 'violence against women act', //         0 -> 2
  esea: 'elementary and secondary education act', // 0 -> 6
  baaja: 'bipartisan american affordability and jobs act', // 0 -> 2 (2026-11-25)
  // Take Care of America's Veterans Act (S. 4744) and the Major Richard Star
  // version (H.R. 9237). The expansion leaves out "of America's" on purpose:
  // Congress spells it with a curly apostrophe, and the title search needs
  // every typed word, so the shorter form finds both whichever way it is typed.
  tcava: 'take care veterans act', //            0 -> 2 (2026-12-25)
  tcav: 'take care veterans act', //             0 -> 2 (2026-12-25)
  mrstcava: 'major richard star take care veterans act', // 0 -> 1 (2026-12-25)
};

/**
 * Expand a search that is entirely a known acronym, or null when it isn't one.
 *
 * Deliberately only matches a whole query. Expanding an acronym inside a longer
 * phrase would fight the every-term-must-match rule — "kosa bill" would become
 * "kids online safety act bill" and then require the word "bill" in the title,
 * finding less than before rather than more.
 */
export function expandSearchAcronym(raw: string): string | null {
  const key = raw.trim().toLowerCase().replace(/[.\s]/g, '');
  return ACRONYM_EXPANSIONS[key] ?? null;
}

/** Acronyms this module knows how to expand — for tests and diagnostics. */
export const KNOWN_ACRONYMS = Object.keys(ACRONYM_EXPANSIONS);

export interface BillReference {
  /** Convex `billType`, or null when only a number was given. */
  billType: string | null;
  /** Digits only, no leading zeros stripped (bill numbers have none). */
  billNumber: string;
}

/**
 * Written forms readers use, mapped to the `billType` stored in Convex.
 *
 * The aliases matter as much as the canonical spellings. "HB"/"SB" are state
 * legislature habits carried over to Congress, where the equivalents are H.R.
 * and S.; a bare "H" prefix ("H1232") means the same. Getting these wrong sends
 * someone to an empty page, so they are mapped rather than rejected.
 */
const TYPE_ALIASES: Readonly<Record<string, string>> = {
  hconres: 'hconres',
  hcr: 'hconres',
  sconres: 'sconres',
  scr: 'sconres',
  hjres: 'hjres',
  hjr: 'hjres',
  sjres: 'sjres',
  sjr: 'sjres',
  hres: 'hres',
  sres: 'sres',
  hr: 'hr',
  hb: 'hr',
  h: 'hr',
  s: 's',
  sb: 's',
};

// Longest tokens first so "hconres" is preferred over "hr" then "h", which
// alternation would otherwise match against the same prefix.
const TYPE_PATTERN = Object.keys(TYPE_ALIASES)
  .sort((a, b) => b.length - a.length)
  .join('|');

/**
 * Anchored end to end, so only a query that is *entirely* a bill reference is
 * treated as one. This is what keeps ordinary title searches containing digits
 * ("9/11 commission", "section 8 housing", "covid 19") out of the number path —
 * they have text after the digits and so never match.
 *
 * Bill numbers run to four digits today; the limit of five leaves headroom
 * without swallowing longer digit strings like "217198", which are ambiguous
 * and better served by a text search.
 */
const REFERENCE_PATTERN = new RegExp(
  `^(?:the)?(?:bill)?(${TYPE_PATTERN})?(\\d{1,5})$`,
);

/**
 * Parse a search string as a bill reference, or null when it isn't one.
 *
 * Punctuation and spacing are discarded before matching, which is what collapses
 * "H.R. 6662", "H B 8344" and "hr6662" into the same thing.
 */
export function parseBillReference(raw: string): BillReference | null {
  const compact = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (compact === '') return null;

  const found = REFERENCE_PATTERN.exec(compact);
  if (!found) return null;

  const [, typeToken, digits] = found;
  // A leading zero would not match any stored bill number.
  if (digits.startsWith('0')) return null;

  return {
    billType: typeToken ? TYPE_ALIASES[typeToken] : null,
    billNumber: digits,
  };
}
