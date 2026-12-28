import { ConvexError, v, type Infer } from "convex/values";
import { bankCents } from "./plaidApi";

const nullableNumber = v.union(v.number(), v.null());
const nullableString = v.union(v.string(), v.null());
export const securityFields = {
  providerSecurityId: v.string(),
  name: v.string(),
  ticker: nullableString,
  type: v.string(),
  currency: v.string(),
  isCashEquivalent: v.boolean(),
  closePrice: nullableNumber,
  closePriceDate: nullableString,
  cusip: nullableString,
  isin: nullableString,
};
export const positionFields = {
  quantity: v.number(),
  valueCents: v.number(),
  basisCents: nullableNumber,
  price: nullableNumber,
  currency: v.string(),
  priceDate: nullableString,
};
export const investmentEventFields = {
  providerTransactionId: v.string(),
  date: v.string(),
  name: v.string(),
  type: v.string(),
  subtype: v.string(),
  amountCents: v.number(),
  feesCents: nullableNumber,
  quantity: nullableNumber,
  price: nullableNumber,
  currency: v.string(),
  cancelTransactionId: nullableString,
};
export const normalizedSecurity = v.object(securityFields);
export const normalizedPosition = v.object({
  ...positionFields,
  providerAccountId: v.string(),
  providerSecurityId: v.string(),
});
export const normalizedInvestmentEvent = v.object({
  ...investmentEventFields,
  providerAccountId: v.string(),
  providerSecurityId: nullableString,
});
export type SecurityData = Infer<typeof normalizedSecurity>;
export type PositionData = Infer<typeof normalizedPosition>;
export type InvestmentEventData = Infer<typeof normalizedInvestmentEvent>;

export const investmentLimits = {
  holdings: 1000,
  securities: 2000,
  events: 5000,
} as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ConvexError("The bank returned incomplete investment data.");
  return value as Record<string, unknown>;
}
function optionalText(value: unknown, max = 240) {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, max)
    : null;
}
function identifier(value: unknown) {
  const result = optionalText(value);
  if (!result || result !== value)
    throw new ConvexError(
      "The bank returned an invalid investment identifier.",
    );
  return result;
}
function numeric(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new ConvexError("The bank returned an invalid investment amount.");
  return value;
}
function optionalNumeric(value: unknown): number | null {
  return value == null ? null : numeric(value);
}
function amount(value: unknown): number {
  return bankCents(numeric(value));
}
function optionalAmount(value: unknown): number | null {
  return value == null ? null : bankCents(numeric(value));
}
function currency(row: Record<string, unknown>) {
  return (
    optionalText(row.iso_currency_code, 20) ??
    optionalText(row.unofficial_currency_code, 20) ??
    "Unknown"
  );
}
function calendarDate(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new ConvexError("The bank returned an invalid investment date.");
  return value;
}
function optionalDate(value: unknown) {
  if (value == null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    throw new ConvexError("The bank returned an invalid valuation date.");
  return value;
}
export function normalizeSecurity(value: unknown): SecurityData {
  const row = record(value);
  return {
    providerSecurityId: identifier(row.security_id),
    name: optionalText(row.name) ?? "Unnamed security",
    ticker: optionalText(row.ticker_symbol, 40),
    type: optionalText(row.type, 80) ?? "Unknown",
    currency: currency(row),
    isCashEquivalent: row.is_cash_equivalent === true,
    closePrice: optionalNumeric(row.close_price),
    closePriceDate: optionalDate(row.close_price_as_of),
    cusip: optionalText(row.cusip, 40),
    isin: optionalText(row.isin, 40),
  };
}
export function normalizePosition(value: unknown): PositionData {
  const row = record(value);
  return {
    providerAccountId: identifier(row.account_id),
    providerSecurityId: identifier(row.security_id),
    quantity: numeric(row.quantity),
    valueCents: amount(row.institution_value),
    basisCents: optionalAmount(row.cost_basis),
    price: optionalNumeric(row.institution_price),
    currency: currency(row),
    priceDate: optionalDate(
      row.institution_price_datetime ?? row.institution_price_as_of,
    ),
  };
}
export function normalizeInvestmentEvent(value: unknown): InvestmentEventData {
  const row = record(value);
  return {
    providerTransactionId: identifier(row.investment_transaction_id),
    providerAccountId: identifier(row.account_id),
    providerSecurityId:
      row.security_id == null ? null : identifier(row.security_id),
    date: calendarDate(row.date),
    name: optionalText(row.name) ?? "Investment activity",
    type: optionalText(row.type, 80) ?? "Unknown",
    subtype: optionalText(row.subtype, 80) ?? "Unknown",
    amountCents: amount(row.amount),
    feesCents: optionalAmount(row.fees),
    quantity: optionalNumeric(row.quantity),
    price: optionalNumeric(row.price),
    currency: currency(row),
    cancelTransactionId:
      row.cancel_transaction_id == null
        ? null
        : identifier(row.cancel_transaction_id),
  };
}

/** Identifies the same activity reported by two copies of one account. */
export const investmentEventKey = (row: {
  date: string;
  amountCents: number;
  type: string;
  subtype: string;
  name: string;
}) =>
  [row.date, row.amountCents, row.type, row.subtype, row.name].join("|");

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  )
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((item, index) => sameValue(item, b[index]));
  }
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(aRecord), ...Object.keys(bRecord)]);
  for (const key of keys)
    if (!sameValue(aRecord[key], bRecord[key])) return false;
  return true;
}

/** True when patching `existing` with `patch` would leave every patched field unchanged. */
export function samePatchFields(
  existing: Record<string, unknown>,
  patch: Record<string, unknown>,
): boolean {
  for (const key of Object.keys(patch))
    if (!sameValue(existing[key], patch[key])) return false;
  return true;
}

/** True when replacing `existing` with `next` would leave every non-system field unchanged. */
export function sameDocumentFields(
  existing: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  const keys = new Set([...Object.keys(existing), ...Object.keys(next)]);
  for (const key of keys) {
    if (key === "_id" || key === "_creationTime") continue;
    if (!sameValue(existing[key], next[key])) return false;
  }
  return true;
}
export function responseArray(response: unknown, field: string) {
  const value = record(response)[field];
  if (!Array.isArray(value))
    throw new ConvexError("The bank returned incomplete investment data.");
  return value as unknown[];
}
export function responseTotal(response: unknown) {
  const total = record(response).total_investment_transactions;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0)
    throw new ConvexError("The bank returned an invalid investment total.");
  return total;
}
