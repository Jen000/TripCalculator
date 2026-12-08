import { HttpError, requireString } from "./http.js";
import { parseReceiptItems, parseShares } from "./splitInput.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateStr(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  // Reject impossible dates like 2025-02-31.
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Validates the user-editable fields shared by POST and PUT /expenses and
// returns them normalized for storage.
export function parseExpenseFields(body) {
  const { date, cost } = body;

  if (!isValidDateStr(date)) throw new HttpError(400, "date must be a valid YYYY-MM-DD date");

  const description = requireString(body.description, "description", 500);
  const whoPaid = requireString(body.whoPaid, "whoPaid", 100);
  const category = requireString(body.category, "category", 100);

  if (cost == null || cost === "") throw new HttpError(400, "cost is required");
  const costNumber = Number(cost);
  if (!Number.isFinite(costNumber) || costNumber < 0 || costNumber > 1e9) {
    throw new HttpError(400, "Invalid cost");
  }

  const costCents = Math.round(costNumber * 100);
  const fields = { date, description, whoPaid, category, costCents };

  // Optional itemized split (from a scanned receipt). When present, Settle Up
  // uses these exact amounts instead of the trip's split rules.
  if (body.shares != null) {
    fields.shares = parseShares(body.shares, costCents);
    if (body.receiptItems != null) fields.receiptItems = parseReceiptItems(body.receiptItems);
  }

  return fields;
}
