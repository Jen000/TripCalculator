#!/bin/bash
# configure-lambdas.sh — brings every function's configuration in line with
# what the code in this directory expects. Safe to re-run.
#
#   1. Runtime        -> the Node.js version in functions.sh (currently nodejs26.x)
#   2. Environment    -> every function gets the shared table-name variables.
#                        Trip endpoints check the caller's access against the
#                        Trips and TripSettings tables, so they all need
#                        TRIPS_TABLE and TRIP_SETTINGS_TABLE. Existing
#                        variables are kept; only missing ones are added.
#   3. IAM (optional) -> with --grant-iam, attaches an inline policy to each
#                        function's role so it can perform those reads (and
#                        lets delete-trip clean up settings and payments).
#
# Usage:
#   ./configure-lambdas.sh               # runtime + env vars
#   ./configure-lambdas.sh --grant-iam   # ...and the IAM policy
#   ./configure-lambdas.sh --dry-run     # print what would change
#
# Table names are read from functions that already have them. Override any of
# them by exporting TRIPS_TABLE, TRIP_SETTINGS_TABLE, EXPENSES_TABLE or
# PAYMENTS_TABLE before running.
#
# Prerequisites: aws cli v2 + jq.

set -euo pipefail
cd "$(dirname "$0")"
source ./functions.sh

GRANT_IAM=false
DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --grant-iam) GRANT_IAM=true ;;
    --dry-run) DRY_RUN=true ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

command -v jq > /dev/null || { echo "jq is required." >&2; exit 1; }

get_env() { # <function> -> JSON object of its environment variables
  aws lambda get-function-configuration \
    --function-name "$1" --region "$REGION" \
    --query 'Environment.Variables' --output json | jq -c '. // {}'
}

# ── Discover the shared table names ──────────────────────────────────────────
echo "🔎 Reading current configuration..."
declare -a ENVS=()
for FN in "${TRIP_FUNCTIONS[@]}"; do
  ENVS+=("$(get_env "$FN")")
done

discover() { # <VAR> -> first value found on any function, or the override
  local var="$1" override="${!1:-}"
  if [ -n "$override" ]; then echo "$override"; return; fi
  printf '%s\n' "${ENVS[@]}" | jq -r --arg v "$var" '.[$v] // empty' | head -n 1
}

SHARED=$(jq -n \
  --arg trips "$(discover TRIPS_TABLE)" \
  --arg settings "$(discover TRIP_SETTINGS_TABLE)" \
  --arg expenses "$(discover EXPENSES_TABLE)" \
  --arg payments "$(discover PAYMENTS_TABLE)" \
  '{TRIPS_TABLE: $trips, TRIP_SETTINGS_TABLE: $settings,
    EXPENSES_TABLE: $expenses, PAYMENTS_TABLE: $payments}
   | with_entries(select(.value != ""))')

for REQUIRED in TRIPS_TABLE TRIP_SETTINGS_TABLE EXPENSES_TABLE; do
  if [ "$(jq -r --arg v "$REQUIRED" '.[$v] // empty' <<<"$SHARED")" = "" ]; then
    echo "Could not determine $REQUIRED from any function. Export it and re-run." >&2
    exit 1
  fi
done
echo "   Shared variables: $SHARED"
echo ""

# ── Runtime + environment ────────────────────────────────────────────────────
for i in "${!TRIP_FUNCTIONS[@]}"; do
  FN="${TRIP_FUNCTIONS[$i]}"
  # Existing values win, so a per-function override is never clobbered.
  MERGED=$(jq -c -n --argjson shared "$SHARED" --argjson current "${ENVS[$i]}" '$shared + $current')

  echo "🔧 $FN -> runtime $RUNTIME"
  if $DRY_RUN; then
    echo "   (dry run) environment: $MERGED"
    continue
  fi

  aws lambda update-function-configuration \
    --function-name "$FN" \
    --runtime "$RUNTIME" \
    --environment "$(jq -c -n --argjson v "$MERGED" '{Variables: $v}')" \
    --region "$REGION" \
    --output text --query 'Runtime' \
    | xargs -I{} echo "   ✅ {}"

  # Lambda accepts one configuration update at a time per function.
  aws lambda wait function-updated --function-name "$FN" --region "$REGION"
done

# ── IAM ──────────────────────────────────────────────────────────────────────
if $GRANT_IAM; then
  echo ""
  echo "🔐 Granting DynamoDB access for trip access checks..."
  ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
  arn() { echo "arn:aws:dynamodb:$REGION:$ACCOUNT_ID:table/$1"; }

  TABLES=$(jq -r '.[]' <<<"$SHARED")
  READ_RESOURCES=$(for t in $TABLES; do arn "$t"; echo "$(arn "$t")/index/*"; done | jq -R . | jq -s .)
  WRITE_RESOURCES=$(for t in $TABLES; do arn "$t"; done | jq -R . | jq -s .)

  READ_POLICY=$(jq -n --argjson res "$READ_RESOURCES" '{
    Version: "2012-10-17",
    Statement: [{
      Sid: "TripAccessChecks",
      Effect: "Allow",
      Action: ["dynamodb:GetItem", "dynamodb:Query"],
      Resource: $res
    }]
  }')
  # delete-trip also removes the trip's settings row, payments and expenses.
  DELETE_TRIP_POLICY=$(jq --argjson res "$WRITE_RESOURCES" '.Statement += [{
    Sid: "TripCleanup",
    Effect: "Allow",
    Action: ["dynamodb:DeleteItem", "dynamodb:BatchWriteItem"],
    Resource: $res
  }]' <<<"$READ_POLICY")

  for FN in "${TRIP_FUNCTIONS[@]}"; do
    ROLE_ARN=$(aws lambda get-function-configuration \
      --function-name "$FN" --region "$REGION" --query 'Role' --output text)
    ROLE_NAME="${ROLE_ARN##*/}"
    POLICY="$READ_POLICY"
    [ "$FN" = "delete-trip" ] && POLICY="$DELETE_TRIP_POLICY"

    if $DRY_RUN; then
      echo "   (dry run) $FN: would attach inline policy trip-access to role $ROLE_NAME"
      continue
    fi
    aws iam put-role-policy \
      --role-name "$ROLE_NAME" \
      --policy-name "trip-access" \
      --policy-document "$POLICY"
    echo "   ✅ $FN ($ROLE_NAME)"
  done
fi

echo ""
echo "✅ Configuration complete. Next: ./deploy.sh"
