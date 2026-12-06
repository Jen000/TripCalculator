import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, queryAll } from "./db.js";
import { HttpError } from "./http.js";

const TRIPS_TABLE = process.env.TRIPS_TABLE;
const TRIP_SETTINGS_TABLE = process.env.TRIP_SETTINGS_TABLE;

export const EXPENSES_TRIP_INDEX = process.env.EXPENSES_TRIP_INDEX || "tripId-index";

// Resolves the caller's relationship to a trip.
//   - "owner"  : the caller has the row in the Trips table
//   - "member" : the caller is listed in TripSettings.members
// Returns { role, settings } (settings is the raw TripSettings item, possibly
// undefined) or throws 403 when the caller has no access to the trip.
//
// Every trip-scoped endpoint must call this: trip IDs arrive from the client,
// and a valid sign-in alone must not be enough to read or change a trip.
export async function requireTripAccess(userSub, tripId, { ownerOnly = false } = {}) {
  if (!TRIPS_TABLE || !TRIP_SETTINGS_TABLE) {
    console.error("TRIPS_TABLE and TRIP_SETTINGS_TABLE env vars are required for trip access checks");
    throw new HttpError(500, "Server misconfigured");
  }

  const [tripRes, settingsRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TRIPS_TABLE, Key: { userSub, tripId } })),
    ddb.send(new GetCommand({ TableName: TRIP_SETTINGS_TABLE, Key: { tripId } })),
  ]);

  const settings = settingsRes.Item;
  if (tripRes.Item) return { role: "owner", settings };

  const isMember = (settings?.members ?? []).some((m) => m.userId === userSub);
  if (!isMember) throw new HttpError(403, "You don't have access to this trip.");
  if (ownerOnly) throw new HttpError(403, "Only the trip owner can do that.");
  return { role: "member", settings };
}

// Finds an expense inside a trip and returns its full key. Expenses are keyed
// by (creator's userSub, expenseId), so in a shared trip the caller is not
// necessarily the partition key. Returns null if the expense isn't in the trip.
export async function findExpenseInTrip(expensesTable, userSub, tripId, expenseId) {
  // Fast path: the caller created it.
  const own = await ddb.send(new GetCommand({
    TableName: expensesTable,
    Key: { userSub, expenseId },
  }));
  if (own.Item) {
    return own.Item.tripId === tripId ? { userSub, expenseId } : null;
  }

  // No Limit: FilterExpression is applied after Limit, so a Limit of 1 would
  // stop reading before reaching the matching row.
  const matches = await queryAll({
    TableName: expensesTable,
    IndexName: EXPENSES_TRIP_INDEX,
    KeyConditionExpression: "tripId = :tripId",
    FilterExpression: "expenseId = :expenseId",
    ExpressionAttributeValues: { ":tripId": tripId, ":expenseId": expenseId },
    ProjectionExpression: "userSub, expenseId",
  });
  if (!matches.length) return null;
  return { userSub: matches[0].userSub, expenseId };
}
