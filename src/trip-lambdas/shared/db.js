import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({});
export const ddb = DynamoDBDocumentClient.from(client);

// DynamoDB returns at most 1 MB per Query/Scan page. These helpers follow
// LastEvaluatedKey so callers always get the complete result set.
async function readAll(Command, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new Command({ ...params, ExclusiveStartKey }));
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

export const queryAll = (params) => readAll(QueryCommand, params);
export const scanAll = (params) => readAll(ScanCommand, params);

// Deletes the given keys 25 at a time, retrying anything DynamoDB hands back
// as unprocessed (throttling) with exponential backoff.
export async function batchDelete(tableName, keys) {
  for (let i = 0; i < keys.length; i += 25) {
    let requests = keys
      .slice(i, i + 25)
      .map((Key) => ({ DeleteRequest: { Key } }));

    for (let attempt = 0; requests.length; attempt++) {
      if (attempt >= 5) {
        throw new Error(`batchDelete: ${requests.length} items left unprocessed in ${tableName}`);
      }
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
      }
      const out = await ddb.send(
        new BatchWriteCommand({ RequestItems: { [tableName]: requests } })
      );
      requests = out.UnprocessedItems?.[tableName] ?? [];
    }
  }
}
