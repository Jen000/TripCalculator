#!/bin/bash
# Shared by deploy.sh, configure-lambdas.sh and tune-lambdas.sh.
# Each entry is "<Lambda function name in AWS>:<handler file>".

REGION="${AWS_REGION:-us-east-1}"

# Newest Node.js runtime AWS Lambda supports. See
# https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
RUNTIME="nodejs26.x"

FUNCTION_MAP=(
  "trip-put-trip:trips/putTrip.js"
  "get-trip:trips/getTrip.js"
  "post-trip:trips/postTrip.js"
  "delete-trip:trips/deleteTrip.js"
  "trip-get-settings:trips/getTripSettings.js"
  "put-trip-settings:trips/putTripSettings.js"
  "post-trip-member:trips/postTripMember.js"
  "delete-trip-member:trips/deleteTripMember.js"
  "exportTripCSV:trips/exportTripCsv.js"
  "get-expenses:expenses/getExpenses.js"
  "post-expense:expenses/postExpense.js"
  "put-expense:expenses/putExpense.js"
  "delete-expense:expenses/deleteExpense.js"
  "get-payments:payments/getPayments.js"
  "post-payment:payments/postPayment.js"
  "delete-payment:payments/deletePayment.js"
  "get-me:users/getMe.js"
  "put-me:users/putMe.js"
)

FUNCTIONS=()
for entry in "${FUNCTION_MAP[@]}"; do
  FUNCTIONS+=("${entry%%:*}")
done
