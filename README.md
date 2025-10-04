# Ledger System

A double-entry accounting system with REST API.

## Setup

1. Copy `.env.example` to `.env` and configure
2. Install dependencies: `npm install`
3. Setup database: `npm run db:migrate`
4. Seed data: `npm run db:seed`
5. Start server: `npm start`

## API Documentation

### Accounts

- `GET /api/accounts` - List all accounts
- `POST /api/accounts` - Create new account
- `GET /api/accounts/:id` - Get account details

### Journal Entries

- `POST /api/journal-entries` - Create journal entry
- `GET /api/journal-entries` - List journal entries
- `GET /api/journal-entries/:id` - Get entry details

### Reports

- `GET /api/reports/trial-balance` - Get trial balance
- `GET /api/reports/balance-sheet` - Get balance sheet
- `GET /api/reports/income-statement` - Get income statement

## Authentication

Include `X-API-KEY` header in all requests.
