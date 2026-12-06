import { DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { findExpenseInTrip, requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.EXPENSES_TABLE;

export const handler = withErrorHandling("DELETE /expenses/{expenseId}", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const expenseId = event.pathParameters?.expenseId;
  if (!expenseId) return response(400, { message: "Missing expenseId" });

  // With ?tripId=, any member of that trip may delete the expense (it may
  // have been recorded by someone else). Without it, only the caller's own
  // expenses are reachable.
  const tripId = event.queryStringParameters?.tripId;
  let key = { userSub, expenseId };
  if (tripId) {
    await requireTripAccess(userSub, tripId);
    key = await findExpenseInTrip(TABLE_NAME, userSub, tripId, expenseId);
    if (!key) return response(404, { message: "Expense not found" });
  }

  try {
    await ddb.send(new DeleteCommand({
      TableName: TABLE_NAME,
      Key: key,
      ConditionExpression: "attribute_exists(expenseId)",
    }));
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { message: "Expense not found" });
    }
    throw err;
  }

  return response(200, { message: "Expense deleted" });
});
