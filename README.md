# TripCalculator

A full-stack travel expense tracker built with React, AWS serverless architecture, and modern UI components. Track your travel expenses across multiple trips with secure authentication and real-time data synchronization.

## Features

### User Experience
- **Multiple Trip Management** - Create and organize unlimited trips
- **Expense Tracking** - Add, view, and manage expenses per trip
- **Receipt Splitting** - Photograph or upload a receipt, tap who had each item, and tax and tip
  are shared in proportion. Save it as a trip expense (Settle Up uses the exact per-person
  amounts) or as a one-off split with friends outside any trip, and tick people off as they pay
- **Summary Dashboard** - View expense breakdowns and totals
- **CSV Export** - Download expense reports for your records
- **Account Management** - Update profile settings and password
- **Responsive Design** - Seamless experience on desktop and mobile
- **Dark/Light Themes** - Toggle between color modes

### Security
- **AWS Cognito Authentication** - Invite-only accounts, no self-registration
- **Token-based Auth** - API Gateway JWT authorizer on every route
- **Per-trip Access Control** - Every trip endpoint verifies the caller owns the trip or was invited to it

### Backend Capabilities
- **Serverless Architecture** - Scales automatically with demand
- **RESTful API** - Clean, documented endpoints
- **DynamoDB Storage** - Fast, reliable NoSQL database
- **API Gateway** - Rate limiting and request validation

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 19, Vite, TypeScript |
| **UI Framework** | Material UI (MUI) |
| **Authentication** | AWS Cognito |
| **Backend** | AWS Lambda (Node.js 26), API Gateway HTTP API |
| **Database** | Amazon DynamoDB |
| **Hosting** | AWS Amplify |
| **CI/CD** | GitHub → Amplify Auto-Deploy |

## API Endpoints

All routes require a Cognito ID token (`Authorization: Bearer <token>`).

### Trips
- `GET /trips` - Trips you own plus trips shared with you
- `POST /trips` - Create a trip
- `PUT /trips/{tripId}` - Rename a trip (owner only)
- `DELETE /trips/{tripId}` - Delete a trip and everything in it (owner only)
- `GET /trips/{tripId}/export` - Export the trip's expenses as CSV

### Trip settings and members
- `GET /trips/{tripId}/settings` - Categories, budgets, people, split rules, members
- `PUT /trips/{tripId}/settings` - Update any of the above (except members)
- `POST /trips/{tripId}/members` - Invite an existing user by email (owner only)
- `DELETE /trips/{tripId}/members/{userId}` - Remove a member (owner), or leave the trip (yourself)

### Expenses
- `GET /expenses?tripId={id}` - Every member's expenses for a trip
- `POST /expenses` - Add an expense
- `PUT /expenses/{expenseId}?tripId={id}` - Edit an expense
- `DELETE /expenses/{expenseId}?tripId={id}` - Delete an expense

### Payments (Settle Up)
- `GET /trips/{tripId}/payments` - Recorded payments
- `POST /trips/{tripId}/payments` - Record a payment
- `DELETE /trips/{tripId}/payments/{paymentId}` - Delete a payment

### Receipts and one-off splits
- `POST /receipts/scan` - Read a receipt photo (`{ image: <base64 JPEG/PNG, max 5 MB> }`) with
  Amazon Textract and return the merchant, date, items, tax, tip and total. The image isn't stored.
- `GET /splits` - Your one-off splits (private to you)
- `POST /splits` - Save a one-off split
- `PUT /splits/{splitId}` - Update a split (including who has paid)
- `DELETE /splits/{splitId}` - Delete a split

An expense may also carry `shares` (`[{ name, cents }]`, adding up to the cost) and
`receiptItems`; when present, Settle Up uses the shares instead of the trip's split rules.

### Profile
- `GET /users/me`, `PUT /users/me` - Your display name

## Project Structure

```
TripCalculator/
├── src/
│   ├── api/              # API client and typed endpoint wrappers
│   ├── components/       # Shared UI (layout, auth gate, dialogs, skeletons)
│   ├── context/          # React Context providers (trips, settings, expenses, payments, user)
│   ├── pages/            # Routes: Summary, ExpenseForm, AllExpenses, SettleUp, TripSettings, Settings
│   ├── utils/            # Small shared helpers
│   ├── trip-lambdas/     # Backend: Lambda handlers, deploy scripts, tests
│   │   ├── shared/       # Modules bundled into every function (db, auth, access checks)
│   │   ├── trips/ expenses/ payments/ users/
│   │   └── test/
│   ├── aws-config.ts     # Amplify (Cognito) configuration
│   ├── theme.ts          # Material UI theme
│   └── main.tsx          # Entry point
├── vite.config.ts
└── package.json
```

## Getting Started

### Prerequisites
- Node.js 22 or higher (for local development)
- npm or yarn
- AWS account with Cognito, Lambda, API Gateway, and DynamoDB configured

### 1. Clone the Repository

```bash
git clone https://github.com/Jen000/TripCalculator.git
cd TripCalculator
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env.local` file in the root directory:

```env
VITE_API_BASE_URL=https://<your-api-id>.execute-api.<region>.amazonaws.com
```

### 4. Update AWS Configuration

Edit `src/aws-config.ts` with your Cognito details:

```typescript
import { Amplify } from 'aws-amplify';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: 'your-user-pool-id',
      userPoolClientId: 'your-app-client-id',
      loginWith: { 
        username: true, 
        email: false 
      },
    },
  },
});
```

### 5. Start Development Server

```bash
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

## AWS Infrastructure Setup

### Amazon Cognito

1. **Create User Pool** with the following settings:
   - Sign-in options: Username only
   - Disable self-registration
   - Create app client (no client secret)

2. **Configure Hosted UI** (optional) or use custom login

3. **Set Allowed Callback URLs:**
   ```
   http://localhost:5173
   https://www.tripexpenses.click
   ```

4. **Set Allowed Sign-out URLs:**
   ```
   http://localhost:5173
   https://www.tripexpenses.click
   ```

### API Gateway

1. **Create an HTTP API** with a **JWT authorizer** pointing at the Cognito user pool
2. **Enable CORS** for `http://localhost:5173` and your production origin, allowing the
   `Authorization` and `Content-Type` headers and `GET`, `POST`, `PUT`, `DELETE`, `OPTIONS`
3. **Create Routes** (see API Endpoints section) and attach the matching Lambda to each

### DynamoDB Tables

| Table | Partition key | Sort key | Indexes |
|-------|---------------|----------|---------|
| Trips | `userSub` (owner) | `tripId` | – |
| Expenses | `userSub` (who recorded it) | `expenseId` | `tripId-index` (PK `tripId`, project ALL), `gsiUserTrip` (PK `userSub`, SK `tripId`) |
| TripSettings | `tripId` | – | – |
| TripMemberships | `userSub` (member) | `tripId` | – |
| Payments | `paymentId` | – | `tripId-index` (PK `tripId`) |
| Users | `userSub` | – | – |
| Splits | `userSub` | `splitId` | – |

### AWS Lambda

The handlers live in `src/trip-lambdas/` and run on **Node.js 26** (`nodejs26.x`), using the
AWS SDK v3 that ships with the runtime. Function names and handler files are listed in
`src/trip-lambdas/functions.sh`.

```bash
cd src/trip-lambdas

# 1. Runtime + environment variables (safe to re-run; --dry-run to preview)
./configure-lambdas.sh

# 2. Upload the code
./deploy.sh                 # all functions
./deploy.sh get-trip        # or just some
```

Every trip endpoint checks the caller's access against the Trips and TripSettings tables,
so each function needs:

- **Environment:** `TRIPS_TABLE` and `TRIP_SETTINGS_TABLE` (plus the table it serves:
  `EXPENSES_TABLE`, `PAYMENTS_TABLE`, `USERS_TABLE`; `TRIP_MEMBERSHIPS_TABLE` and
  `COGNITO_USER_POOL_ID` for the member functions). `configure-lambdas.sh` copies the shared
  table names to every function.
- **IAM:** `dynamodb:GetItem` on Trips and TripSettings, and `dynamodb:Query` on the
  `tripId-index` of the tables it reads. `./configure-lambdas.sh --grant-iam` attaches an
  inline policy for this to each function's role.

#### Receipt splitting

`create-receipt-infra.sh` sets up everything receipt splitting needs, in one go: the `Splits`
table, a `trip-receipts-lambda-role` role allowed to call Textract `AnalyzeExpense` and use that
table, the `scan-receipt` and `splits` functions, and the API routes (attached to your existing
HTTP API with its JWT authorizer). Run it once, from CloudShell, before `deploy.sh`:

```bash
cd src/trip-lambdas
./create-receipt-infra.sh --dry-run   # preview
./create-receipt-infra.sh
./deploy.sh post-expense put-expense scan-receipt splits
```

Make sure the API's CORS settings allow `PUT` and `DELETE`. Textract charges about one cent
per scanned receipt; entering items by hand costs nothing.

Run the handler tests with `npm run test:lambdas` from the repo root.

## Deployment

### AWS Amplify Deployment

1. **Connect Repository:**
   - Go to AWS Amplify Console
   - Connect your GitHub repository
   - Select the main branch

2. **Configure Build Settings:**
   ```yaml
   version: 1
   frontend:
     phases:
       preBuild:
         commands:
           - npm ci
       build:
         commands:
           - npm run build
     artifacts:
       baseDirectory: dist
       files:
         - '**/*'
     cache:
       paths:
         - node_modules/**/*
   ```

3. **Set Environment Variables:**
   - `VITE_API_BASE_URL` = Your API Gateway URL

4. **Configure Rewrites and Redirects:**
   - **Source:** `/<*>`
   - **Target:** `/index.html`
   - **Status:** `200` (SPA)

5. **Deploy** - Amplify will automatically build and deploy on every push to main

## Testing

### Local Testing
```bash
npm run dev
```

### Backend Testing
```bash
npm test               # everything below
npm run test:lambdas   # unit tests for the Lambda handlers (mocked DynamoDB/Cognito/Textract)
npm run test:unit      # receipt split math
```
For live checks, call the API with a real ID token and watch the function's CloudWatch logs.

### Example Test Requests

**Create Trip:**
```bash
curl -X POST https://your-api.execute-api.region.amazonaws.com/trips \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Paris 2026"}'
```

## Troubleshooting

### Blank Trips/Expenses
- Verify CORS settings in API Gateway
- Check network requests in browser DevTools
- Review Lambda CloudWatch logs
- Confirm production domain in Cognito allowed origins

### Authentication Issues
- Verify Cognito User Pool and App Client IDs
- Check callback URLs match exactly
- Ensure user exists and is confirmed

### API Errors
- Validate API Gateway deployment
- Check Lambda function permissions
- Verify DynamoDB table names and permissions

## Export Functionality

From the Summary page:
1. Click **Export CSV** button
2. Download generated file
3. Filename includes trip name for easy organization

CSV includes: date, description, who paid, category, cost, created-at timestamp and expense ID,
for every member of the trip.

## Contributing

Contributions are welcome! Please follow these steps:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

Please ensure:
- Code follows project style guidelines
- Tests are included where applicable
- Documentation is updated

## License

This project is open source and available under the [MIT License](LICENSE).

## Acknowledgements

Built with these technologies:
- [React](https://react.dev/) - UI framework
- [Vite](https://vitejs.dev/) - Build tool
- [Material UI](https://mui.com/) - Component library
- [AWS Amplify](https://aws.amazon.com/amplify/) - Hosting & deployment
- [AWS Cognito](https://aws.amazon.com/cognito/) - Authentication
- [AWS Lambda](https://aws.amazon.com/lambda/) - Serverless functions
- [Amazon DynamoDB](https://aws.amazon.com/dynamodb/) - Database

## Contact

For questions or support, please open an issue on GitHub.

---

**Made with care for travelers who want to track their expenses**