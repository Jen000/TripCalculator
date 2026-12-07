import { queryAll } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.PAYMENTS_TABLE;
const TRIP_INDEX = process.env.PAYMENTS_TRIP_INDEX || "tripId-index";

export const handler = withErrorHandling("GET /trips/{tripId}/payments", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  await requireTripAccess(userSub, tripId);

  const payments = await queryAll({
    TableName: TABLE_NAME,
    IndexName: TRIP_INDEX,
    KeyConditionExpression: "tripId = :tripId",
    ExpressionAttributeValues: { ":tripId": tripId },
  });

  // Oldest first
  payments.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));

  return response(200, { payments });
});
