import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";

const TABLE_NAME = process.env.USERS_TABLE;

export const handler = withErrorHandling("PUT /users/me", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const body = parseJsonBody(event, { required: true });
  const firstName = requireString(body.firstName, "firstName", 100);

  await ddb.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: { userSub },
    UpdateExpression: "SET firstName = :firstName, updatedAt = :updatedAt",
    ExpressionAttributeValues: {
      ":firstName": firstName,
      ":updatedAt": new Date().toISOString(),
    },
  }));

  return response(200, { message: "Profile updated", userSub, firstName });
});
