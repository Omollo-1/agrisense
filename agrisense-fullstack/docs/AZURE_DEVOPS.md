# Azure DevOps setup

Two pipelines: `azure-pipelines.yml` (API + web: CI on every PR, deploy on `main`) and `azure-pipelines-mobile.yml` (mobile checks).
The YAML was validated for syntax only. It has **not been run** against a real Azure DevOps organisation, so expect to tweak names on first run.

## 1. Repo, boards, branch policy
1. Azure DevOps → new project → **Repos** → push this folder.
2. Use short-lived app-scoped branches (for example `web/<task>`, `mobile/<task>`, `api/<task>`, or `shared/<task>`) from `main`; open reviewed PRs back to `main`. Keep `main` as the single integration branch rather than maintaining permanent app branches.
3. **Branch policy on `main`**: require a PR, 1 reviewer, and the `CI` build to pass. The PR pipeline typechecks and tests all workspaces, including both UI libraries and both apps, so shared changes are checked together.
4. **Boards**: create Epics for *API*, *Web*, *Mobile*, *Data/ML*; add the open items from the README "Known limits".

## 2. Azure resources (one resource group, e.g. `rg-agrisense-prod`, region South Africa North or West Europe)
| Resource | Notes |
|---|---|
| **Azure Database for MySQL – Flexible Server (8.0)** | Create database `agrisense`. Keep TLS required. Allow the App Service (VNet integration, or its outbound IPs in the firewall). Never `0.0.0.0/0`. |
| **App Service (Linux, Node 22)** – API | App settings below. Health check path `/api/health`. HTTPS only. |
| **Static Web App** – web | Copy its *deployment token* into Key Vault as `SWA-DEPLOY-TOKEN`. |
| **Key Vault** | Secrets: `DB-PASSWORD`, `JWT-SECRET`, `SWA-DEPLOY-TOKEN`. |

### API app settings
```
NODE_ENV=production
PORT=8080
DB_HOST=<server>.mysql.database.azure.com   DB_PORT=3306   DB_NAME=agrisense
DB_USER=agrisense_app   DB_PASSWORD=@Microsoft.KeyVault(SecretUri=...)
DB_SSL=true
JWT_SECRET=@Microsoft.KeyVault(SecretUri=...)     # >= 32 random chars: openssl rand -base64 48
CORS_ORIGINS=https://<your-static-web-app>.azurestaticapps.net
TRUST_PROXY=1
```
Do **not** set `SEED_DEMO_USER` (the API refuses to start in production if it is). The server applies pending migrations on start.

## 3. Pipeline plumbing
1. **Service connection**: Project settings → Service connections → Azure Resource Manager (workload identity federation) scoped to the resource group. Name it e.g. `sc-agrisense`.
2. **Variable group `agrisense-prod`** (Pipelines → Library): *Link secrets from Key Vault* for `DB_PASSWORD`, `JWT_SECRET`, `SWA_DEPLOY_TOKEN`. Add plain variables:
   `AZURE_SERVICE_CONNECTION=sc-agrisense`, `API_APP_NAME=<app service name>`, `WEB_API_URL=https://<app service>.azurewebsites.net` (no trailing slash), `MOBILE_API_URL` (same https URL).
3. **Environment `production`** (Pipelines → Environments) with an **Approval** check, so nothing deploys unreviewed.
4. Pipelines → New → existing YAML → `azure-pipelines.yml`; again for `azure-pipelines-mobile.yml`.

`WEB_API_URL` is baked into the web build (`VITE_API_URL`) and into the CSP `connect-src`, so changing the API URL means a rebuild.

## 4. First data load
Dashboard tables are empty until the ML output is ingested. Run from a machine that can reach the DB (use Azure Cloud Shell or a temporary firewall rule):
```
npm run ml:synthetic                     # demo data only
DB_HOST=... DB_USER=... DB_PASSWORD=... DB_SSL=true npm run ingest
```
Synthetic runs are labelled "Demo data" in the dashboard. Replace with real Earth Engine output before showing farmers or funders.

## 5. Mobile release
Local/dev: `npm run dev:mobile`, set `EXPO_PUBLIC_API_URL` (use `http://10.0.2.2:4000` for the Android emulator; a physical phone needs your PC's LAN IP).
Store builds: add `eas.json`, an `EXPO_TOKEN` secret, and uncomment the EAS step in `azure-pipelines-mobile.yml`. Production builds must use an **https** API URL.

## 6. Security checklist
- [ ] No secrets in the repo or pipeline YAML (only Key Vault references)
- [ ] `JWT_SECRET` rotated if ever exposed (this signs out everyone)
- [ ] DB user `agrisense_app` has rights on `agrisense` only, not admin
- [ ] Database backups enabled, retention >= 7 days
- [ ] Branch policy and deployment approval on
