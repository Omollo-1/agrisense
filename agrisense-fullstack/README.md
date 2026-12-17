# AgriSense Kenya: full-stack

Crop-stress and flood early warning. Express + MySQL API, React web app, React Native (Expo) mobile app, shared packages, and the Python ML pipeline that feeds the dashboard.

```
apps/api        Express 5 + MySQL (migrations, auth, dashboard endpoints, ML ingest)
apps/web        React 19 + Vite: Register, Sign In, protected Dashboard
apps/mobile     React Native (Expo): Register, Sign In, protected Dashboard
packages/shared    zod schemas, typed API client, design tokens (used by web AND mobile)
packages/ui-web    Button, Input, Card, Layout (+ Alert, RiskBadge)   <- "Extra Mile" web library
packages/ui-mobile Button, Input, Card, Screen (+ Alert, RiskBadge)  <- "Extra Mile" mobile library
services/ml     Python pipeline (synthetic mode works offline; Earth Engine mode needs your GEE account)
azure-pipelines*.yml, docs/AZURE_DEVOPS.md
```

## Run locally
Needs Node 20+, MySQL 8 (or MariaDB 10.11), Python 3.10+ for the ML step.
```bash
cp .env.example apps/api/.env          # fill DB_*, set JWT_SECRET (>= 32 chars). Local only, gitignored
npm ci
mysql -uroot -e "CREATE DATABASE agrisense; CREATE USER 'agrisense'@'%' IDENTIFIED BY '<pw>'; GRANT ALL ON agrisense.* TO 'agrisense'@'%';"
npm run migrate                        # users, sessions, dashboard tables
npm run ml:synthetic && npm run ingest # demo data; prints a random demo-user password ONCE (needs SEED_DEMO_USER=true, dev only)
npm run dev:api     # http://localhost:4000
npm run dev:web     # http://localhost:5173
npm run dev:mobile  # Expo; set EXPO_PUBLIC_API_URL (Android emulator: http://10.0.2.2:4000)
```
`npm run typecheck` and `npm test` run everything. API tests need a MySQL they can wipe (`agrisense_test`; override with `TEST_DB_*`).

## App development workflow
This is a monorepo: `apps/api`, `apps/web`, and `apps/mobile` are developed from the same `main` branch. Use short-lived, app-scoped branches such as `web/dashboard`, `mobile/map-screen`, `api/alerts`, or `shared/theme-update`; create them from the latest `main` and open a PR back to `main`. Do not keep permanent branches per app, since they drift and make shared changes harder to synchronize.

Web and mobile have platform-specific UI components, but should follow the same design language. Put shared design tokens and API contracts in `packages/shared`; when a change affects a shared package, update every affected app in the same PR. The PR pipeline typechecks and tests all workspaces before merge.

Keep your branch current with `main` while working, and merge only through reviewed PRs. See [the branch policy and pipeline setup](docs/AZURE_DEVOPS.md#1-repo-boards-branch-policy) for the required `main` protections.

## How auth works
New registrations are held as pending until the email address is verified with a six-digit code sent through SMTP. Codes expire after 10 minutes, are stored as keyed hashes, and have a limited number of attempts. After verification, the user signs in normally; registration does not automatically create a session. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` in `apps/api/.env` (or Azure App Service settings) before enabling real signups. Keep credentials out of source control.

Sign In returns a signed JWT that points at a row in `sessions`. Every request re-checks that row, so **Sign Out really revokes the token on the server** (not just on the device). Passwords are bcrypt-hashed (>= 10 chars, letter + number). Login and registration are rate-limited, wrong-email and wrong-password look identical, and users cannot choose their own role. Web keeps the token in `localStorage` (XSS trade-off, mitigated by a strict CSP); mobile uses the OS secure store.

## Verified vs not verified
Verified in the build environment: shared (10), API (33, real MariaDB), ui-web (9), web (13) and mobile (10) tests; typecheck on all; API bundle boots; ingest of the synthetic outputs; a browser run of the web flow against the real API/DB; Expo's Metro bundles the Android app.

**Not verified, please check:**
- Mobile has not been run on a phone or emulator. Its tests run the real screens through react-native-web with a stand-in for the native stack, so layout, touch targets, keyboard and secure-store behaviour need a device check.
- Tests ran on MariaDB 10.11. Azure uses MySQL 8; SQL is standard but untested there.
- SMTP delivery has not been verified against a real mail server; configure SMTP credentials locally before testing signup delivery.
- The Azure pipelines are syntax-checked only.
- The ML outputs are **synthetic**; the Earth Engine path has not been run on live data. Do not present dashboard numbers as real until it is.
- Web and mobile share validation and the API client but their auth state code is separate (small duplication).
- No password reset, email verification or refresh tokens yet. Add before a public launch.
