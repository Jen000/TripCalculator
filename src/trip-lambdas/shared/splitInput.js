import { HttpError } from "./http.js";

const MAX_PEOPLE = 50;
const MAX_ITEMS = 200;
const MAX_CENTS = 1e11;

function isCents(n, { allowNegative = false } = {}) {
  return Number.isInteger(n) && Math.abs(n) <= MAX_CENTS && (allowNegative || n >= 0);
}

function cleanName(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${field} needs a name`);
  const name = value.trim();
  if (name.length > 100) throw new HttpError(400, `${field} names must be 100 characters or fewer`);
  return name;
}

// shares: [{ name, cents }] — how much of the total each person owes.
// Must add up exactly to totalCents.
export function parseShares(value, totalCents, field = "shares") {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PEOPLE) {
    throw new HttpError(400, `${field} must be a non-empty array`);
  }
  const seen = new Set();
  const shares = value.map((s) => {
    const name = cleanName(s?.name, field);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new HttpError(400, `${field} lists ${name} more than once`);
    seen.add(key);
    if (!isCents(s.cents, { allowNegative: true })) {
      throw new HttpError(400, `${field} amounts must be whole cents`);
    }
    return { name, cents: s.cents };
  });
  const sum = shares.reduce((a, s) => a + s.cents, 0);
  if (sum !== totalCents) {
    throw new HttpError(400, `${field} add up to ${sum} cents but the total is ${totalCents}`);
  }
  return shares;
}

// receiptItems: [{ description, priceCents, assignees: [name] }] — kept so
// an itemized split can be reviewed and edited later.
export function parseReceiptItems(value) {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) {
    throw new HttpError(400, "receiptItems must be an array");
  }
  return value.map((item) => {
    const description = typeof item?.description === "string" ? item.description.trim().slice(0, 200) : "";
    if (!isCents(item?.priceCents, { allowNegative: true })) {
      throw new HttpError(400, "Each receipt item needs a priceCents in whole cents");
    }
    const assignees = Array.isArray(item.assignees)
      ? item.assignees.slice(0, MAX_PEOPLE).map((n) => cleanName(n, "receiptItems.assignees"))
      : [];
    return { description, priceCents: item.priceCents, assignees };
  });
}

export function parseCents(value, field) {
  if (value == null) return 0;
  if (!isCents(value)) throw new HttpError(400, `${field} must be a non-negative number of cents`);
  return value;
}
