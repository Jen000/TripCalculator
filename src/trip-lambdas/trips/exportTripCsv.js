import { queryAll } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { EXPENSES_TRIP_INDEX, requireTripAccess } from "./access.js";

const EXPENSES_TABLE = process.env.EXPENSES_TABLE;

const HEADER = ["date", "description", "whoPaid", "category", "cost", "createdAt", "expenseId"];

function responseCsv(filename, csv) {
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Access-Control-Allow-Origin": "*",
    },
    body: csv,
  };
}

export function csvEscape(v) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Neutralize spreadsheet formulas: a cell starting with = + - @ (or a
  // tab/CR) would be executed by Excel/Sheets when the export is opened.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export const handler = withErrorHandling("GET /trips/{tripId}/export", async (event) => {
  if (!EXPENSES_TABLE) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event?.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "tripId is required" });

  await requireTripAccess(userSub, tripId);

  // Every member's expenses for the trip, not just the caller's.
  const expenses = await queryAll({
    TableName: EXPENSES_TABLE,
    IndexName: EXPENSES_TRIP_INDEX,
    KeyConditionExpression: "tripId = :t",
    ExpressionAttributeValues: { ":t": tripId },
  });

  // Oldest -> newest
  const sortKey = (e) => e.createdAt ?? `${e.date}T00:00:00.000Z`;
  expenses.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  const lines = [HEADER.join(",")];
  for (const e of expenses) {
    const cost = typeof e.costCents === "number" ? (e.costCents / 100).toFixed(2) : "";
    lines.push(
      [e.date, e.description, e.whoPaid, e.category, cost, e.createdAt, e.expenseId]
        .map(csvEscape)
        .join(",")
    );
  }

  // tripId is a path parameter; keep the header value to safe characters.
  const safeId = String(tripId).replace(/[^A-Za-z0-9_-]/g, "");
  return responseCsv(`trip-${safeId}-expenses.csv`, lines.join("\n") + "\n");
});
