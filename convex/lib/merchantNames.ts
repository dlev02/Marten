/**
 * Bank descriptors arrive shouting: "SQ *BLUE BOTTLE COFFEE #0421 ****1234".
 * These helpers turn them into a readable merchant name without guessing at
 * meaning. Users can still rename any merchant; rules run on the cleaned name.
 */
// Starred payment-processor prefixes require an explicit "*" so ordinary words
// like "Spotify", "Spectrum", "Square", or "Postmates" are never truncated.
const STARRED_PROCESSOR_PREFIX =
  /^(?:sq|tst|sp|py|pp|dd|dnh|ck|cko|google|paypal|apl\*?pay|amzn mktp(?:\s+us)?|amazon mktp(?:\s+us)?|amzn digital)\s*\*\s*/i;
// Space-delimited statement prefixes require trailing whitespace; longest first
// so "purchase" is matched before shorter alternatives.
const WORD_PROCESSOR_PREFIX =
  /^(?:debit card purchase|visa dda pur|pos purchase|pos debit|checkcard|chkcard|amzn mktp(?:\s+us)?|amazon mktp(?:\s+us)?|amzn digital|aplpay|ach debit|ach credit|purchase|pos|ach)\s+/i;
const MASKED_DIGITS_TEST = /(?:[x*#•·]{3,}\s*\d{0,4}|\b\d{0,4}[x*]{4,}\b)/i;
const MASKED_DIGITS = /(?:[x*#•·]{3,}\s*\d{0,4}|\b\d{0,4}[x*]{4,}\b)/gi;
const EXPLICIT_STORE_NUMBER = /\s#\s?\d{2,}\b|\bstore\s?#?\d+\b/i;
const BARE_STORE_NUMBER = /\s\d{4,}(?=\s|$)/i;
const US_STATES =
  "(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)";
const TRAILING_CITY_STATE = new RegExp(
  `\\s+[A-Z][A-Za-z.'-]+\\s+${US_STATES}(?:\\s+US(?:A)?)?$`,
);
const TRAILING_STATE = new RegExp(`\\s+${US_STATES}(?:\\s+US(?:A)?)?$`);
const SMALL_WORDS = new Set([
  "of",
  "and",
  "the",
  "at",
  "in",
  "on",
  "for",
  "de",
]);

function titleCase(value: string) {
  return value
    .toLowerCase()
    .split(/(\s+|-|\/)/)
    .map((part, index) =>
      /^\s+$|^-$|^\/$/.test(part)
        ? part
        : index > 0 && SMALL_WORDS.has(part)
          ? part
          : part.replace(
              /^(['"(]?)(\p{L})/u,
              (_, open, letter) => open + letter.toUpperCase(),
            ),
    )
    .join("")
    .replace(/\bMc(\p{L})/gu, (_, letter) => `Mc${letter.toUpperCase()}`)
    .replace(/'S\b/g, "'s");
}

/**
 * Normalizes an already-structured provider merchant name (e.g. Plaid's
 * enriched `merchant_name` or Lunch Flow's `merchant`) without running
 * raw-descriptor stripping over clean brand names.
 */
export function structuredMerchantName(
  value: string | null | undefined,
): string {
  if (!value) return "";
  const cleaned = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned.slice(0, 120) : "";
}

/** True when a provider string still looks like a raw card statement descriptor. */
export function looksLikeRawDescriptor(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const shouting =
    trimmed === trimmed.toUpperCase() &&
    /[A-Z]/.test(trimmed) &&
    trimmed.length >= 6 &&
    /\s/.test(trimmed);
  return (
    STARRED_PROCESSOR_PREFIX.test(trimmed) ||
    WORD_PROCESSOR_PREFIX.test(trimmed) ||
    MASKED_DIGITS_TEST.test(trimmed) ||
    EXPLICIT_STORE_NUMBER.test(trimmed) ||
    shouting
  );
}

/** Cleans a raw bank descriptor into a display name. Returns "" if nothing readable remains. */
export function cleanMerchantName(raw: string): string {
  let name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const originallyShouting = name === name.toUpperCase() && /[A-Z]/.test(name);
  const afterStar = name.replace(STARRED_PROCESSOR_PREFIX, "");
  if (afterStar !== name && /\p{L}/u.test(afterStar)) name = afterStar;
  else {
    const afterWord = name.replace(WORD_PROCESSOR_PREFIX, "");
    if (afterWord !== name && /\p{L}/u.test(afterWord)) name = afterWord;
  }
  name = name.replace(MASKED_DIGITS, " ");
  name = name.replace(/[*|]+/g, " ").replace(/\s+/g, " ").trim();
  if (originallyShouting) {
    const withoutCityState = name.replace(TRAILING_CITY_STATE, "").trim();
    if (
      withoutCityState !== name &&
      withoutCityState.split(/\s+/).length >= 2 &&
      withoutCityState.length >= 3
    ) {
      name = withoutCityState;
    } else {
      const withoutState = name.replace(TRAILING_STATE, "").trim();
      if (withoutState.length >= 3) name = withoutState;
    }
  } else {
    const withoutState = name.replace(TRAILING_STATE, "").trim();
    if (withoutState.length >= 3) name = withoutState;
  }
  name = name.replace(EXPLICIT_STORE_NUMBER, " ").replace(/\s+/g, " ").trim();
  if (originallyShouting)
    name = name.replace(BARE_STORE_NUMBER, " ").replace(/\s+/g, " ").trim();
  // Descriptors are often cut mid-word ("CASTAWAY HOSTEL HO"); drop a trailing
  // one- or two-letter fragment only on shouting statements when two real words remain.
  if (originallyShouting)
    name = name.replace(/^((?:\S{3,}\s+){1,}\S{3,})\s+[A-Za-z]{1,2}$/, "$1");
  name = name.replace(/[\s,.-]+$/, "").trim();
  if (!name) return "";
  const shouting = name === name.toUpperCase() && /[A-Z]/.test(name);
  return (shouting ? titleCase(name) : name).slice(0, 120);
}

/** Picks a structured merchant name when clean, else cleans the raw descriptor. */
export function resolveProviderMerchant(
  structured: string | null | undefined,
  raw: string | null | undefined,
  fallback = "Unknown merchant",
): string {
  const cleanStructured = structuredMerchantName(structured);
  if (cleanStructured && !looksLikeRawDescriptor(cleanStructured))
    return cleanStructured;
  return merchantDisplayName(cleanStructured || raw || "", fallback);
}

/** Falls back to the raw text (trimmed) when cleaning strips everything. */
export function merchantDisplayName(
  raw: string,
  fallback = "Unknown merchant",
) {
  return (
    cleanMerchantName(raw) ||
    (/\p{L}/u.test(raw) ? raw.trim().slice(0, 120) : "") ||
    fallback
  );
}

/**
 * Some banks send the account holder's nickname (or just their first name) as
 * the account name. When the official product name is available and the name
 * is a lone word without digits, the official name is far more useful.
 */
export function preferredAccountName(
  name: string | null | undefined,
  officialName: string | null | undefined,
): string {
  const nickname = (name ?? "").trim();
  const official = (officialName ?? "").trim();
  const loneWord = nickname.split(/\s+/).length <= 1 && !/\d/.test(nickname);
  const lowercase = nickname.length > 0 && nickname === nickname.toLowerCase();
  const chosen =
    official && (!nickname || loneWord || lowercase) ? official : nickname;
  const readable =
    chosen === chosen.toUpperCase() && /[A-Z]/.test(chosen)
      ? titleCase(chosen)
      : chosen;
  return (readable || official || nickname || "Bank account").slice(0, 120);
}
