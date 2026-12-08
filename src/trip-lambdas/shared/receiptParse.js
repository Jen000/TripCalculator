// Turns a Textract AnalyzeExpense response into the shape the app edits:
//   { merchant, date, items: [{ description, priceCents }], subtotalCents,
//     taxCents, tipCents, totalCents }
// Every field may be null/empty — the user reviews and corrects the result.

// Lines Textract sometimes reports as items that are really receipt totals or
// payment details.
const NON_ITEM_RE =
  /^(sub\s*-?\s*total|total|tax|sales tax|tip|gratuity|change|cash|visa|mastercard|amex|discover|debit|credit|balance|amount due|payment)\b/i;

// "$1,234.56" -> 123456, "2.00-" / "(2.00)" / "-2.00" -> -200. Null if no amount.
export function parseMoneyCents(text) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s) || /^\$\s*-/.test(s);
  const match = s.replace(/,(?=\d{3}\b)/g, "").match(/\d+(?:[.,]\d{1,2})?/);
  if (!match) return null;
  const value = Number(match[0].replace(",", "."));
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return negative ? -cents : cents;
}

function parseQuantity(text) {
  if (typeof text !== "string") return null;
  const match = text.match(/\d+(?:\.\d+)?/);
  const n = match ? Number(match[0]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function isoDate(y, m, d) {
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

// Receipt dates come in many formats. US ordering (M/D/Y) is assumed for
// ambiguous numeric dates. Returns YYYY-MM-DD or null.
export function parseReceiptDate(text) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  let m;
  if ((m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) return isoDate(+m[1], +m[2], +m[3]);
  if ((m = s.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) return isoDate(+m[3], +m[1], +m[2]);
  if ((m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/))) {
    const month = MONTHS[m[1].toLowerCase()];
    return month ? isoDate(+m[3], month, +m[2]) : null;
  }
  if ((m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/))) {
    const month = MONTHS[m[2].toLowerCase()];
    return month ? isoDate(+m[3], month, +m[1]) : null;
  }
  return null;
}

const fieldType = (f) => f?.Type?.Text?.toUpperCase();
const fieldValue = (f) => f?.ValueDetection?.Text?.trim() ?? "";

function cleanDescription(text) {
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}

function parseLineItem(lineItem) {
  const fields = {};
  for (const f of lineItem.LineItemExpenseFields ?? []) {
    const type = fieldType(f);
    if (type && !(type in fields)) fields[type] = fieldValue(f);
  }

  let priceCents = parseMoneyCents(fields.PRICE);
  if (priceCents === null) {
    const unit = parseMoneyCents(fields.UNIT_PRICE);
    const qty = parseQuantity(fields.QUANTITY) ?? 1;
    if (unit !== null) priceCents = Math.round(unit * qty);
  }

  // Fall back to the raw row text with the price stripped off the end.
  let description = fields.ITEM || fields.PRODUCT_CODE || "";
  if (!description && fields.EXPENSE_ROW) {
    description = fields.EXPENSE_ROW.replace(/[-$\d.,()\s]+$/, "");
  }
  description = cleanDescription(description);

  const qty = parseQuantity(fields.QUANTITY);
  if (qty && qty !== 1 && description && !/^\d/.test(description)) {
    description = `${qty} × ${description}`;
  }

  if (priceCents === null || !description || NON_ITEM_RE.test(description)) return null;
  return { description, priceCents };
}

export function parseExpenseResponse(response) {
  const doc = response?.ExpenseDocuments?.[0];
  const summary = {};
  for (const f of doc?.SummaryFields ?? []) {
    const type = fieldType(f);
    // Keep the first (usually most prominent) value of each type.
    if (type && !(type in summary)) summary[type] = fieldValue(f);
  }

  const items = [];
  for (const group of doc?.LineItemGroups ?? []) {
    for (const lineItem of group.LineItems ?? []) {
      const item = parseLineItem(lineItem);
      if (item) items.push(item);
    }
  }

  return {
    merchant: summary.VENDOR_NAME ? cleanDescription(summary.VENDOR_NAME).slice(0, 100) : null,
    date: parseReceiptDate(summary.INVOICE_RECEIPT_DATE),
    items: items.slice(0, 200),
    subtotalCents: parseMoneyCents(summary.SUBTOTAL),
    taxCents: parseMoneyCents(summary.TAX),
    tipCents: parseMoneyCents(summary.GRATUITY ?? summary.TIP),
    totalCents: parseMoneyCents(summary.TOTAL ?? summary.AMOUNT_DUE ?? summary.AMOUNT_PAID),
  };
}
