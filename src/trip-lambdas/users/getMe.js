import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, withErrorHandling } from "./http.js";

const TABLE_NAME = process.env.USERS_TABLE;

export const handler = withErrorHandling("GET /users/me", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const result = await ddb.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { userSub },
  }));

  return response(200, {
    userSub,
    firstName: result.Item?.firstName ?? null,
  });
});
