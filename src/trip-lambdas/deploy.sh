#!/bin/bash
# deploy.sh — zips and deploys the code for all Lambda functions.
#
# Usage: ./deploy.sh [function-name ...]     (no arguments = all functions)
# Prerequisites: aws cli configured, correct AWS_PROFILE / region set.
#
# Run ./configure-lambdas.sh first whenever the runtime or the required
# environment variables change (see README).

set -euo pipefail
cd "$(dirname "$0")"
source ./functions.sh

ONLY=("$@")
wanted() {
  [ ${#ONLY[@]} -eq 0 ] && return 0
  for name in "${ONLY[@]}"; do [ "$name" = "$1" ] && return 0; done
  return 1
}

TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

for entry in "${FUNCTION_MAP[@]}"; do
  FUNCTION_NAME="${entry%%:*}"
  HANDLER_FILE="${entry#*:}"
  wanted "$FUNCTION_NAME" || continue
  ZIP_PATH="$TMP_DIR/$FUNCTION_NAME.zip"

  echo "📦 Packaging $FUNCTION_NAME ($HANDLER_FILE)..."

  # Each zip is flat (-j): the handler plus every shared module, which is why
  # handlers import "./db.js" rather than "../shared/db.js".
  zip -j "$ZIP_PATH" "$HANDLER_FILE" shared/*.js package.json > /dev/null

  echo "🚀 Deploying $FUNCTION_NAME..."
  aws lambda update-function-code \
    --function-name "$FUNCTION_NAME" \
    --zip-file "fileb://$ZIP_PATH" \
    --region "$REGION" \
    --output text --query 'FunctionName' \
    | xargs -I{} echo "   ✅ {}"

  aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$REGION"
done

echo ""
echo "✅ Deploy complete."
