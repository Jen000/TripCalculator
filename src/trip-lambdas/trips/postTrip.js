import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";

const TRIPS_TABLE = process.env.TRIPS_TABLE;

export const handler = withErrorHandling("POST /trips", async (event) => {
  if (!TRIPS_TABLE) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const body = parseJsonBody(event, { required: true });
  const name = requireString(body.name, "Trip name", 100);

  const trip = {
    userSub,                 // PK — the owner
    tripId: randomUUID(),    // SK
    name,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(new PutCommand({
    TableName: TRIPS_TABLE,
    Item: trip,
    ConditionExpression: "attribute_not_exists(tripId)",
  }));

  return response(201, { trip });
});
