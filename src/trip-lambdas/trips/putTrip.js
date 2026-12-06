import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";

const TABLE_NAME = process.env.TRIPS_TABLE;

export const handler = withErrorHandling("PUT /trips/{tripId}", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  const body = parseJsonBody(event, { required: true });
  const name = requireString(body.name, "name", 100);

  try {
    // The key includes the caller's userSub, so only the owner's row can
    // match; the condition turns "no such row" into an error instead of an
    // upsert.
    await ddb.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userSub, tripId },
      ConditionExpression: "attribute_exists(tripId)",
      UpdateExpression: "SET #n = :name, updatedAt = :updatedAt",
      ExpressionAttributeNames: { "#n": "name" },
      ExpressionAttributeValues: {
        ":name": name,
        ":updatedAt": new Date().toISOString(),
      },
    }));
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(403, { message: "Only the trip owner can rename this trip." });
    }
    throw err;
  }

  return response(200, { message: "Trip renamed" });
});
