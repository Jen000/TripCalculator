#!/bin/bash
# create-receipt-infra.sh — one-time setup for receipt scanning and one-off
# splits. Safe to re-run: anything that already exists is left as is (the
# function code is updated).
#
# Creates:
#   - DynamoDB table "Splits" (PK userSub, SK splitId), on-demand billing
#   - IAM role "trip-receipts-lambda-role": logs, textract:AnalyzeExpense,
#     read/write on the Splits table
#   - Lambda functions "scan-receipt" and "splits" (nodejs26.x, arm64)
#   - API routes on the existing HTTP API, using the same JWT authorizer as
#     GET /trips:
#       POST /receipts/scan                 -> scan-receipt
#       GET|POST /splits                    -> splits
#       PUT|DELETE /splits/{splitId}        -> splits
#
# Usage: ./create-receipt-infra.sh [--dry-run]
# Optional: export API_ID=... if the API can't be found automatically.
# Prerequisites: aws cli v2, jq, zip. Run from AWS CloudShell in us-east-1.

set -euo pipefail
cd "$(dirname "$0")"
source ./functions.sh

DRY_RUN=false
[ "${1:-}" = "--dry-run" ] && DRY_RUN=true

TABLE_NAME="${SPLITS_TABLE:-Splits}"
ROLE_NAME="trip-receipts-lambda-role"

run() { # print in dry-run mode, otherwise execute
  if $DRY_RUN; then echo "   (dry run) $*"; else "$@"; fi
}

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo "Account $ACCOUNT_ID, region $REGION"

# ── 1. Splits table ──────────────────────────────────────────────────────────
echo ""
echo "1. DynamoDB table $TABLE_NAME"
if aws dynamodb describe-table --table-name "$TABLE_NAME" --region "$REGION" > /dev/null 2>&1; then
  echo "   ✓ exists"
else
  run aws dynamodb create-table \
    --table-name "$TABLE_NAME" \
    --attribute-definitions AttributeName=userSub,AttributeType=S AttributeName=splitId,AttributeType=S \
    --key-schema AttributeName=userSub,KeyType=HASH AttributeName=splitId,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    --region "$REGION" --output text --query 'TableDescription.TableName'
  $DRY_RUN || aws dynamodb wait table-exists --table-name "$TABLE_NAME" --region "$REGION"
  echo "   ✅ created"
fi
TABLE_ARN="arn:aws:dynamodb:$REGION:$ACCOUNT_ID:table/$TABLE_NAME"

# ── 2. IAM role ──────────────────────────────────────────────────────────────
echo ""
echo "2. IAM role $ROLE_NAME"
NEW_ROLE=false
if aws iam get-role --role-name "$ROLE_NAME" > /dev/null 2>&1; then
  echo "   ✓ exists"
else
  run aws iam create-role --role-name "$ROLE_NAME" --output text --query 'Role.Arn' \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
  NEW_ROLE=true
  echo "   ✅ created"
fi
run aws iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
run aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name receipts-access \
  --policy-document "$(jq -c -n --arg table "$TABLE_ARN" '{
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["textract:AnalyzeExpense"], Resource: "*" },
      { Effect: "Allow",
        Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        Resource: $table }
    ]}')"
ROLE_ARN="arn:aws:iam::$ACCOUNT_ID:role/$ROLE_NAME"
if $NEW_ROLE && ! $DRY_RUN; then
  echo "   ⏳ waiting for the new role to propagate..."
  sleep "${ROLE_WAIT:-15}"
fi

# ── 3. Lambda functions ──────────────────────────────────────────────────────
echo ""
echo "3. Lambda functions"
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

ensure_function() { # <name> <handler file> <memory MB> <timeout s> <env JSON>
  local name="$1" file="$2" memory="$3" timeout="$4" env="$5"
  local zip="$TMP_DIR/$name.zip" handler
  handler="$(basename "$file" .js).handler"
  package_function "$file" "$zip"

  if aws lambda get-function --function-name "$name" --region "$REGION" > /dev/null 2>&1; then
    run aws lambda update-function-code --function-name "$name" --zip-file "fileb://$zip" \
      --region "$REGION" --output text --query 'FunctionName' > /dev/null
    echo "   ✓ $name exists — code updated"
    return
  fi

  # A freshly created role can take a few seconds before Lambda may assume it.
  for attempt in 1 2 3 4 5; do
    if run aws lambda create-function \
      --function-name "$name" \
      --runtime "$RUNTIME" \
      --architectures arm64 \
      --role "$ROLE_ARN" \
      --handler "$handler" \
      --zip-file "fileb://$zip" \
      --memory-size "$memory" \
      --timeout "$timeout" \
      --environment "$env" \
      --region "$REGION" --output text --query 'FunctionName' > /dev/null; then
      break
    fi
    [ "$attempt" = 5 ] && { echo "   ❌ could not create $name" >&2; exit 1; }
    echo "   ⏳ retrying $name in 10s..."
    sleep 10
  done
  $DRY_RUN || aws lambda wait function-active-v2 --function-name "$name" --region "$REGION"
  echo "   ✅ $name created"
}

# Textract usually answers in 2–6 s; allow headroom.
ensure_function scan-receipt receipts/scanReceipt.js 1024 30 '{"Variables":{}}'
ensure_function splits splits/splits.js 1024 10 \
  "$(jq -c -n --arg t "$TABLE_NAME" '{Variables: {SPLITS_TABLE: $t}}')"

# ── 4. API routes ────────────────────────────────────────────────────────────
echo ""
echo "4. API Gateway routes"
if [ -z "${API_ID:-}" ]; then
  for id in $(aws apigatewayv2 get-apis --region "$REGION" --query 'Items[].ApiId' --output text); do
    if [ -n "$(aws apigatewayv2 get-routes --api-id "$id" --region "$REGION" \
        --query "Items[?RouteKey=='GET /trips'].RouteId" --output text)" ]; then
      [ -n "${API_ID:-}" ] && { echo "More than one API has GET /trips. Export API_ID and re-run." >&2; exit 1; }
      API_ID="$id"
    fi
  done
fi
[ -z "${API_ID:-}" ] && { echo "Couldn't find the API (no HTTP API has GET /trips). Export API_ID." >&2; exit 1; }
echo "   API $API_ID"

ROUTES_JSON=$(aws apigatewayv2 get-routes --api-id "$API_ID" --region "$REGION" --output json)
REF_ROUTE=$(jq -c '.Items[] | select(.RouteKey == "GET /trips")' <<<"$ROUTES_JSON")
AUTH_ID=$(jq -r '.AuthorizerId // empty' <<<"$REF_ROUTE")
AUTH_TYPE=$(jq -r '.AuthorizationType // "NONE"' <<<"$REF_ROUTE")
REF_INTEGRATION=$(jq -r '.Target // "" | sub("^integrations/"; "")' <<<"$REF_ROUTE")
PAYLOAD_VERSION="2.0"
if [ -n "$REF_INTEGRATION" ]; then
  PAYLOAD_VERSION=$(aws apigatewayv2 get-integration --api-id "$API_ID" --integration-id "$REF_INTEGRATION" \
    --region "$REGION" --query 'PayloadFormatVersion' --output text)
fi
if [ "$AUTH_TYPE" != "JWT" ] || [ -z "$AUTH_ID" ]; then
  echo "GET /trips doesn't use a JWT authorizer (found: $AUTH_TYPE). Not creating unprotected routes." >&2
  exit 1
fi
echo "   Using authorizer $AUTH_ID, payload format $PAYLOAD_VERSION"

INTEGRATIONS_JSON=$(aws apigatewayv2 get-integrations --api-id "$API_ID" --region "$REGION" --output json)

integration_for() { # <function name> -> integration id (created if needed)
  local fn_arn="arn:aws:lambda:$REGION:$ACCOUNT_ID:function:$1" id
  id=$(jq -r --arg arn "$fn_arn" '[.Items[] | select(.IntegrationUri == $arn)][0].IntegrationId // empty' <<<"$INTEGRATIONS_JSON")
  if [ -z "$id" ]; then
    if $DRY_RUN; then
      echo "   (dry run) create integration for $1" >&2
      id="dry-run-$1"
    else
      id=$(aws apigatewayv2 create-integration --api-id "$API_ID" --region "$REGION" \
        --integration-type AWS_PROXY --integration-uri "$fn_arn" \
        --payload-format-version "$PAYLOAD_VERSION" --query 'IntegrationId' --output text)
    fi
  fi

  # Allow API Gateway to invoke the function (ignore "already exists").
  if ! $DRY_RUN; then
    aws lambda add-permission --function-name "$1" --region "$REGION" \
      --statement-id "apigateway-$API_ID" --action lambda:InvokeFunction \
      --principal apigateway.amazonaws.com \
      --source-arn "arn:aws:execute-api:$REGION:$ACCOUNT_ID:$API_ID/*/*" > /dev/null 2>&1 || true
  fi
  echo "$id"
}

SCAN_INTEGRATION=$(integration_for scan-receipt)
SPLITS_INTEGRATION=$(integration_for splits)

for spec in \
  "POST /receipts/scan|$SCAN_INTEGRATION" \
  "GET /splits|$SPLITS_INTEGRATION" \
  "POST /splits|$SPLITS_INTEGRATION" \
  "PUT /splits/{splitId}|$SPLITS_INTEGRATION" \
  "DELETE /splits/{splitId}|$SPLITS_INTEGRATION"; do
  ROUTE_KEY="${spec%%|*}"
  TARGET="${spec#*|}"
  if jq -e --arg k "$ROUTE_KEY" '.Items[] | select(.RouteKey == $k)' <<<"$ROUTES_JSON" > /dev/null; then
    echo "   ✓ $ROUTE_KEY exists"
    continue
  fi
  run aws apigatewayv2 create-route --api-id "$API_ID" --region "$REGION" \
    --route-key "$ROUTE_KEY" --target "integrations/$TARGET" \
    --authorization-type JWT --authorizer-id "$AUTH_ID" --output text --query 'RouteId' > /dev/null
  echo "   ✅ $ROUTE_KEY"
done

# Stages without auto-deploy need an explicit deployment to pick up new routes.
for stage in $(aws apigatewayv2 get-stages --api-id "$API_ID" --region "$REGION" \
    --query 'Items[?AutoDeploy!=`true`].StageName' --output text); do
  run aws apigatewayv2 create-deployment --api-id "$API_ID" --stage-name "$stage" \
    --region "$REGION" --output text --query 'DeploymentId' > /dev/null
  echo "   ✅ deployed stage $stage"
done

echo ""
echo "✅ Receipt splitting infrastructure is ready."
echo "   If your API's CORS settings list allowed methods, make sure PUT and DELETE are included."
