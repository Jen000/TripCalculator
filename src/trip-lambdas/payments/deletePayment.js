import { DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.PAYMENTS_TABLE;

export const handler = withErrorHandling(
  "DELETE /trips/{tripId}/payments/{paymentId}",
  async (event) => {
    if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

    const userSub = getUserSub(event);
    if (!userSub) return response(401, { message: "Unauthorized" });

    const tripId = event.pathParameters?.tripId;
    const paymentId = event.pathParameters?.paymentId;
    if (!tripId || !paymentId) return response(400, { message: "Missing tripId or paymentId" });

    await requireTripAccess(userSub, tripId);

    try {
      // The condition ties the payment to the trip the caller was just
      // authorized for, so a paymentId from another trip can't be deleted.
      await ddb.send(new DeleteCommand({
        TableName: TABLE_NAME,
        Key: { paymentId },
        ConditionExpression: "tripId = :tripId",
        ExpressionAttributeValues: { ":tripId": tripId },
      }));
    } catch (err) {
      if (err.name === "ConditionalCheckFailedException") {
        return response(404, { message: "Payment not found" });
      }
      throw err;
    }

    return response(200, { message: "Payment deleted" });
  }
);
