import { queryAll } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { EXPENSES_TRIP_INDEX, requireTripAccess } from "./access.js";
import { isValidDateStr } from "./expenseInput.js";

const TABLE_NAME = process.env.EXPENSES_TABLE;

export const handler = withErrorHandling("GET /expenses", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const { from, to, tripId } = event.queryStringParameters || {};
  if (!tripId) return response(400, { message: "tripId is required" });

  if ((from && !isValidDateStr(from)) || (to && !isValidDateStr(to))) {
    return response(400, { message: "Invalid date range. Use ?from=YYYY-MM-DD&to=YYYY-MM-DD" });
  }

  await requireTripAccess(userSub, tripId);

  // All expenses for the trip (every member's), via the tripId GSI.
  let items = await queryAll({
    TableName: TABLE_NAME,
    IndexName: EXPENSES_TRIP_INDEX,
    KeyConditionExpression: "tripId = :tripId",
    ExpressionAttributeValues: { ":tripId": tripId },
  });

  if (from) items = items.filter((x) => typeof x.date === "string" && x.date >= from);
  if (to) items = items.filter((x) => typeof x.date === "string" && x.date <= to);

  // Newest first
  items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  return response(200, { expenses: items });
});
