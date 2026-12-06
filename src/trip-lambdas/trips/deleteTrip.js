import { DeleteCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { batchDelete, ddb, queryAll } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { EXPENSES_TRIP_INDEX } from "./access.js";

const TRIPS_TABLE = process.env.TRIPS_TABLE;
const EXPENSES_TABLE = process.env.EXPENSES_TABLE;
const EXPENSES_GSI = process.env.EXPENSES_GSI || "gsiUserTrip";
const TRIP_SETTINGS_TABLE = process.env.TRIP_SETTINGS_TABLE;
const TRIP_MEMBERSHIPS_TABLE = process.env.TRIP_MEMBERSHIPS_TABLE;
const PAYMENTS_TABLE = process.env.PAYMENTS_TABLE;
const PAYMENTS_TRIP_INDEX = process.env.PAYMENTS_TRIP_INDEX || "tripId-index";

// Keys of every expense in the trip, including ones recorded by other
// members. Falls back to just the owner's expenses if the trip-wide index
// can't be read (e.g. this function's role lacks access to it).
async function listTripExpenseKeys(userSub, tripId) {
  let items;
  try {
    items = await queryAll({
      TableName: EXPENSES_TABLE,
      IndexName: EXPENSES_TRIP_INDEX,
      KeyConditionExpression: "tripId = :t",
      ExpressionAttributeValues: { ":t": tripId },
      ProjectionExpression: "userSub, expenseId",
    });
  } catch (err) {
    console.warn("Trip-wide expense lookup failed, deleting owner's expenses only:", err.message);
    items = await queryAll({
      TableName: EXPENSES_TABLE,
      IndexName: EXPENSES_GSI,
      KeyConditionExpression: "userSub = :u AND tripId = :t",
      ExpressionAttributeValues: { ":u": userSub, ":t": tripId },
      ProjectionExpression: "userSub, expenseId",
    });
  }
  return items.map((x) => ({ userSub: x.userSub, expenseId: x.expenseId }));
}

// Secondary cleanup must never fail the request: the trip itself is already
// gone, so log and move on.
async function bestEffort(label, fn) {
  try {
    await fn();
  } catch (err) {
    console.warn(`${label} cleanup failed:`, err.message);
  }
}

export const handler = withErrorHandling("DELETE /trips/{tripId}", async (event) => {
  if (!TRIPS_TABLE || !EXPENSES_TABLE) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event?.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "tripId required" });

  // 1) Delete the trip row. The key includes the caller's userSub, so the
  // condition fails for anyone but the owner — and nothing else is touched
  // unless this succeeds.
  try {
    await ddb.send(new DeleteCommand({
      TableName: TRIPS_TABLE,
      Key: { userSub, tripId },
      ConditionExpression: "attribute_exists(tripId)",
    }));
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(403, { message: "Only the trip owner can delete this trip." });
    }
    throw err;
  }

  // 2) Delete every expense in the trip.
  const expenseKeys = await listTripExpenseKeys(userSub, tripId);
  if (expenseKeys.length) await batchDelete(EXPENSES_TABLE, expenseKeys);

  // 3) Membership rows, settings, and payments.
  if (TRIP_SETTINGS_TABLE) {
    await bestEffort("TripMemberships/TripSettings", async () => {
      if (TRIP_MEMBERSHIPS_TABLE) {
        const settings = await ddb.send(new GetCommand({
          TableName: TRIP_SETTINGS_TABLE,
          Key: { tripId },
        }));
        const membershipKeys = (settings.Item?.members ?? [])
          .map((m) => m.userId)
          .filter(Boolean)
          .map((memberSub) => ({ userSub: memberSub, tripId }));
        if (membershipKeys.length) await batchDelete(TRIP_MEMBERSHIPS_TABLE, membershipKeys);
      }
      await ddb.send(new DeleteCommand({ TableName: TRIP_SETTINGS_TABLE, Key: { tripId } }));
    });
  }

  if (PAYMENTS_TABLE) {
    await bestEffort("Payments", async () => {
      const payments = await queryAll({
        TableName: PAYMENTS_TABLE,
        IndexName: PAYMENTS_TRIP_INDEX,
        KeyConditionExpression: "tripId = :t",
        ExpressionAttributeValues: { ":t": tripId },
        ProjectionExpression: "paymentId",
      });
      if (payments.length) {
        await batchDelete(PAYMENTS_TABLE, payments.map((p) => ({ paymentId: p.paymentId })));
      }
    });
  }

  return response(200, {
    message: "Trip deleted",
    deletedExpenses: expenseKeys.length,
  });
});
