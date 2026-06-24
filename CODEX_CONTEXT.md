# Codex Context: Monura

Use this file as the first read for future Codex sessions. It is a compact map of the application, the primary code paths, and the places that usually matter for changes.

## Product Summary

Monura is a food storage tracker for pantry inventory, storage zones, expiry pressure, reserve levels, and shopping lists. Users sign in through Keycloak, then manage pantry items, zones, alerts, restock/use-soon planning, and flexible shopping lists.

## Active Runtime

The active application is the root `Next.js` + `TypeScript` app.

| Area | Files | Notes |
| --- | --- | --- |
| App shell | `app/layout.tsx`, `app/page.tsx`, `app/login/page.tsx` | Home is protected and redirects unauthenticated users to `/login?next=/`. Login page renders the Keycloak preview/redirect UI. |
| Main UI | `components/monura-app.tsx` | Large client component that owns app state, module navigation, CRUD form state, fetch calls, toasts, filtering, and rendering. |
| Login UI | `components/login-preview.tsx` | Client-side login preview that loads `/api/auth-config`, auto-redirects to `/auth/login`, and handles error/logout states. |
| Client helpers | `lib/client/helpers.ts` | Module metadata, demo data, formatting, status labels, priority sorting, zone summaries, and client-side item filtering. |
| Server service | `lib/server/monura-service.ts` | Main business logic. Validation, normalization, DB reads/writes, row mapping, expiry/low-stock derivation, overview stats. |
| Auth service | `lib/server/auth.ts` | Keycloak OIDC/PKCE, in-memory auth state and sessions, session cookie handling, login/callback/logout handlers. |
| Database | `lib/server/db.ts` | PostgreSQL pool, runtime schema creation, transaction helper, testing pool override. |
| Route helpers | `lib/server/http.ts`, `lib/server/errors.ts` | JSON body parsing, id/number parsing, standard error responses. |
| Shared types | `lib/types.ts` | DTOs used by UI and route/service layers. |
| Styling/assets | `app/globals.css`, `public/assets/*` | Shared app/login styling and icons. |

Do not start with `backend/` or `frontend/` unless the task explicitly mentions the legacy implementation.

## Commands

| Task | Command |
| --- | --- |
| Install JS deps | `npm install` |
| Dev server | `npm run dev` |
| Production build | `npm run build` |
| Start built app | `npm run start` |
| TypeScript/Vitest tests | `npm test` |
| Docker stack | `docker compose up --build` |
| Legacy Python tests | `python -m unittest backend.tests.test_app` |

`package.json` uses Next `^15.3.0`, React `^19.0.0`, TypeScript `^5.7.2`, `pg`, `vitest`, and `pg-mem`. Docker uses Node `24-alpine` and Next standalone output.

## Request Flow

1. Browser opens `/`.
2. `app/page.tsx` calls `getServerSession()`.
3. If no valid session, Next redirects to `/login?next=/`.
4. `/login` renders `LoginPreview`, which fetches `/api/auth-config`.
5. If not authenticated and no error/logout query exists, login preview redirects to `/auth/login?next=...`.
6. `/auth/login` creates PKCE verifier/challenge and pending state in memory, then redirects to Keycloak.
7. Keycloak redirects to `/auth/callback`.
8. Callback exchanges code for tokens, builds a user profile from JWT claims, stores an in-memory app session, sets `monura_session`, and redirects back to the sanitized next path.
9. Authenticated UI loads `/api/session`, `/api/overview`, `/api/zones`, `/api/items`, and `/api/shopping-lists`.

Important auth constraint: sessions and pending auth state are stored in process memory in `lib/server/auth.ts`. They are lost on server restart and are not shared across multiple app instances.

## API Map

All data APIs except `/api/health` and `/api/auth-config` require `requireApiSession(request)`.

| Route | Methods | Service functions |
| --- | --- | --- |
| `/api/health` | `GET` | Returns `{ status: "ok" }`. |
| `/api/auth-config` | `GET` | `getRequestSession`, `buildAuthConfig`; clears stale session cookie if needed. |
| `/api/session` | `GET` | Returns active session payload. |
| `/api/overview` | `GET` | `computeOverview(await fetchItems())`. |
| `/api/items` | `GET`, `POST` | `fetchItems(filters)`, `createItem(body)`. Query filters: `search`, `category`, `location`, `status`. |
| `/api/items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateItem(id, body)`, `deleteItem(id)`. |
| `/api/items/[id]/adjust` | `POST` | `adjustQuantity(id, delta)`. Clamps quantity at zero. |
| `/api/zones` | `GET`, `POST` | `fetchZones()`, `createZone(body)`. |
| `/api/zones/[id]` | `PATCH`, `PUT`, `DELETE` | `updateZone(id, body)`, `deleteZone(id)`. |
| `/api/shopping-lists` | `GET`, `POST` | `fetchShoppingLists()`, `createShoppingList(body)`. |
| `/api/shopping-lists/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingList(id, body)`, `deleteShoppingList(id)`. |
| `/api/shopping-lists/[id]/items` | `POST` | `createShoppingListItem(listId, body)`. |
| `/api/shopping-items/[id]` | `PATCH`, `PUT`, `DELETE` | `updateShoppingListItem(id, body)`, `deleteShoppingListItem(id)`. |
| `/auth/login` | `GET` | `handleLogin`. |
| `/auth/callback` | `GET` | `handleCallback`. |
| `/auth/logout` | `GET` | `handleLogout`. |

Route handlers are intentionally thin. Put business rules in `lib/server/monura-service.ts`, not in `app/api/**/route.ts`.

## Data Model

Schema is created at runtime by `ensureDatabase()` in `lib/server/db.ts`.

| Table | Main columns | Notes |
| --- | --- | --- |
| `items` | `id`, `name`, `category`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes`, `created_at`, `updated_at` | `storage_zone` is text, not a DB foreign key. Service validates it against `zones`. |
| `zones` | `id`, `name`, `floor`, `room`, `details`, `created_at`, `updated_at` | Unique index on `LOWER(name)`. Existing item zones are backfilled at startup. |
| `shopping_lists` | `id`, `name`, `notes`, `created_at`, `updated_at` | Ordered by recent update/create/name. |
| `shopping_list_items` | `id`, `shopping_list_id`, `name`, `amount`, `unit`, `details`, `notes`, `is_checked`, `created_at`, `updated_at` | FK cascades on list delete. |

Derived DTO fields:

| DTO | Derived fields |
| --- | --- |
| `PantryItem` | `expiryState`, `daysUntilExpiry`, `isLowStock`, `isTrackedCategory`. |
| `ShoppingList` | `totalItems`, `checkedItems`, `pendingItems`, embedded `items`. |
| `OverviewPayload` | Stats, categories, storage zones, up to 6 alerts. |

Date handling uses `YYYY-MM-DD` local dates for `best_before`. Items expiring within `EXPIRY_WARNING_DAYS = 7` are `"expiring"`; dates before today are `"expired"`; no date is `"none"`.

## Validation Rules

Payload validators reject unexpected fields. Empty bodies are allowed by `readJsonBody`, but service update functions reject empty update payloads.

| Entity | Accepted fields |
| --- | --- |
| Item | `name`, `category`, `storage_zone`, `quantity`, `unit`, `minimum_quantity`, `best_before`, `notes` |
| Zone | `name`, `floor`, `room`, `details` |
| Shopping list | `name`, `notes` |
| Shopping item | `name`, `amount`, `unit`, `details`, `notes`, `is_checked` |

Notable rules:

- `quantity` and `minimum_quantity` must be numeric and zero or greater.
- `storage_zone` must match an existing zone. Create a zone before creating items.
- Zone names are unique case-insensitively.
- Renaming a zone updates assigned item `storage_zone` values in the same transaction.
- Deleting a zone fails if any pantry items still reference it.
- Shopping item optional metadata is intentionally flexible: `amount`, `unit`, `details`, and `notes` can be empty.

## UI Architecture

`components/monura-app.tsx` is one large client component. It fetches full datasets and applies most view filtering client-side through `lib/client/helpers.ts`.

State groups:

| State | Purpose |
| --- | --- |
| `session` | User display and logout URL. |
| `zones`, `allItems`, `shoppingLists`, `overview` | Server data snapshots. |
| `activeModule`, `launcherOpen` | Module navigation and launcher state. Hash mirrors active module. |
| `filters` | Pantry search/category/location/status/global search. |
| `editingItem`, `editingZone`, form states | Drawer and inline zone/list forms. |
| `activeShoppingListId` | Selected planning list. |
| `theme`, `toastMessage`, `loading`, `dataError` | UI shell behavior. |

Modules:

| Module | Behavior |
| --- | --- |
| `home` | Launcher cards for the other workspaces. |
| `pantry` | Stats, filters, alert rail, inventory cards, add/edit drawer, consume/restock actions. |
| `alerts` | Prioritized expired/expiring/low-stock queue. |
| `zones` | Zone create/edit/delete and zone summary cards. |
| `planning` | Shopping lists, list items, restock pressure, expiry timeline. |

Client fetch helper behavior: a `401` redirects to `/login?next=<current path + hash>`. Mutations refresh page data afterward using `refreshPage()` or `refreshShoppingLists()`.

## Auth And Keycloak

Config lives in `lib/server/config.ts` and environment variables.

| Variable | Default |
| --- | --- |
| `MONURA_KEYCLOAK_URL` | `http://keycloak.snadro.ddns.net` |
| `MONURA_KEYCLOAK_INTERNAL_URL` | Same as external URL unless set |
| `MONURA_KEYCLOAK_REALM` | `monura` |
| `MONURA_KEYCLOAK_CLIENT_ID` | `monura-web` |
| `MONURA_KEYCLOAK_REDIRECT_URI` | `http://monura.snadro.ddns.net/auth/callback` |

Keycloak realm and theme:

| Area | Files | Notes |
| --- | --- | --- |
| Realm import | `keycloak/realm/monura-realm.json` | Realm `monura`, public client `monura-web`, PKCE S256, demo user `chef` / `monura-demo`. |
| Theme | `keycloak/themes/monura/login/*` | Custom login FTL, CSS, theme toggle JS, and icons. Mounted by Docker Compose. |

The app cookie is `monura_session`, `httpOnly`, `sameSite=lax`, secure only when redirect URI starts with `https://`.

## Database And Docker

Database config in `lib/server/config.ts`:

| Variable | Default |
| --- | --- |
| `MONURA_DB_HOST` | `localhost` |
| `MONURA_DB_PORT` | `5432` |
| `MONURA_DB_NAME` | `monura` |
| `MONURA_DB_USER` | `monura` |
| `MONURA_DB_PASSWORD` | `monura` |
| `MONURA_DB_SSLMODE` | `prefer` locally, `disable` in Compose |
| `MONURA_DB_CONNECT_TIMEOUT` | `10` |
| `MONURA_DB_DSN` | Empty; if set, overrides host/port/name/user/password |

`docker-compose.yml` starts:

| Service | Purpose |
| --- | --- |
| `monura` | Next standalone server on container port `8000`. |
| `monura-db` | PostgreSQL 16 app database. |
| `keycloak` | Keycloak 25.0.6, realm import, mounted Monura theme. |
| `keycloak-db` | PostgreSQL 16 Keycloak database. |

The Dockerfile only copies `app`, `components`, `lib`, and `public` into the Next build. It does not include legacy `backend/` or `frontend/`.

## Tests

Primary tests are in `tests/monura-service.test.ts`.

Coverage includes:

- Runtime schema creation via `pg-mem`.
- Item creation, update, filtering, expiry/low-stock derivation.
- Zone existence requirement, rename propagation, delete guard.
- Shopping list and item creation/update/delete/counts.
- Auth config, PKCE URL generation, logout URL generation, next-path sanitization, JWT profile parsing.

Run `npm test` after service, auth, DB, route, or type changes. Run `npm run build` when touching route handlers, Next pages, or TypeScript types because App Router route context typing can fail only at build time.

Legacy Python tests mirror many service behaviors under `backend/tests/test_app.py`. They are not run by `npm test`.

## Legacy Implementation

The repository still contains an older Python/static implementation:

| Area | Files | Notes |
| --- | --- | --- |
| Python backend | `backend/app.py`, `backend/db.py` | Threading HTTP server, duplicated auth/session/service/API logic, PostgreSQL via `psycopg`, SQLite path for tests. |
| Static frontend | `frontend/index.html`, `frontend/main-app.js`, `frontend/renderers.js`, `frontend/helpers.js`, `frontend/styles.css`, `frontend/login.*` | DOM-rendered version of the same modules and API usage. |
| Python deps | `requirements.txt` | `psycopg[binary]>=3.1,<4`. |

Treat this as legacy unless requested. If a task explicitly requires parity across both runtimes, update the TypeScript path first, then mirror the relevant behavior into `backend/` and `frontend/`, and run both JS and Python tests.

## High-Value Editing Guidance

- For business rules, edit `lib/server/monura-service.ts` and update `tests/monura-service.test.ts`.
- For API shape, update `lib/types.ts`, service functions, route handlers, and UI fetch/mapping code together.
- For auth behavior, edit `lib/server/auth.ts`; remember sessions are process-local maps.
- For main UI behavior, most code is in `components/monura-app.tsx`; helper-only display/filter logic belongs in `lib/client/helpers.ts`.
- For visual changes, use `app/globals.css`; Keycloak theme has separate CSS under `keycloak/themes/monura/login/resources/css/monura-login.css`.
- For new persistent fields, update runtime schema creation, row mappers, validators, shared types, tests, and any form state.
- Do not edit generated `.next/`, `node_modules/`, or Docker volumes.

## Common Pitfalls

- `items.storage_zone` is denormalized text. A zone rename has explicit code to propagate the new name to items.
- Deleting a zone is intentionally blocked while items reference it.
- Main UI fetches all items and filters locally, even though `/api/items` also supports query filters.
- Auth callbacks depend on in-memory pending state. Restarting the server during login invalidates the callback.
- Multi-instance deployment would need external shared session storage before scaling.
- `GET /api/auth-config` is public so `/login` can render and redirect.
- `PUT` handlers are aliases of `PATCH` for item, zone, shopping list, and shopping item updates.
- PowerShell treats `[id]` as a wildcard pattern. Use `-LiteralPath` when reading files in bracketed route directories.
