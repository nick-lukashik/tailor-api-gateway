# tailor-api-gateway

The single entry of `tailor-web` into Tailor (decision D-138 names it). It checks the person as every Tailor service does, passes requests to the service that owns the data and joins their answers for a screen; it owns nothing and holds no business rule. One OpenAPI document for the web: `/openapi.json`.

Behind it: `tailor-api-profile` (the profile, the master CV), `tailor-api-sources` (intakes and raw items), `tailor-api-parser` (parses), `tailor-api-catalog` (the base of vacancies), `tailor-api-tracker` (the person's pool and applications), `tailor-api-generator` (matches). Built from [`nest-starter`](https://github.com/nick-lukashik/nest-starter) (`.template-version`) without the database.

## Getting started

```sh
pnpm install
pnpm env:local       # .env from .env.example: port 4001, the services on 4000, 4002–4006
pnpm dev
pnpm verify          # lint + typecheck + build + test; no Docker: the services are stand-ins
```

## Environment

| Variable                                                                                                | Default                             | What                                                                                         |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `PROFILE_URL`, `SOURCES_URL`, `PARSER_URL`, `CATALOG_URL`, `TRACKER_URL`, `GENERATOR_URL`               | `http://tailor-api-<name>.prod.svc` | the services behind                                                                          |
| `SOURCES_TOKEN`                                                                                         | none (secret)                       | the `INTERNAL_API_TOKEN` of tailor-api-sources: the raw text of a vacancy of the shared base |
| `ACCESS_MODE`, `ID_JWKS_URL`, `TOKEN_ISSUER`, `TOKEN_AUDIENCE`                                          | `token`, the platform's             | as in tailor-api-profile; in the open mode every service behind must be open too             |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_VERSION`, `METRICS_PORT`, `TRUST_PROXY_HOPS`, `SHUTDOWN_DELAY_MS` | as in nest-starter                  | `PORT` 4001 locally                                                                          |

## API

Every route but `GET /me` needs the `tailor` role (checked here, 401 / 403, and again by each service). The caller's `Authorization` header and `x-request-id` go to the service as they came; the service's error comes back with its status, code, message, details (each `path`, `message` and the machine-readable `code`: `invalid_type`, `too_big`, `unrecognized_keys`, `duplicate_id`, `unknown_employment`, …), extra fields (`currentVersion`) and `retry-after`. A 5xx other than 503/504, or a service that does not answer, is a 503 that names the service.

| Method and path                                                                                                                      | Goes to                          | What                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/me`                                                                                                                     | here                             | `{ userId, allowed }`                                                                                                                                                                                            |
| `GET, PUT /api/v1/profile`, `GET /profile/versions`, `/profile/versions/:version`, `/profile/schema`, `/profile/cv.pdf`              | profile                          | everything tailor-api-profile exposes, under the same paths; bodies are not read here; the PDF is streamed with its file name                                                                                    |
| `POST /api/v1/vacancies/intake` `{ items: [{ url?, text? }] }`                                                                       | sources, then parser and catalog | 201 `IntakeProgress`: the run and the stage of each item                                                                                                                                                         |
| `POST /api/v1/vacancies/intake/import` `{ file }`                                                                                    | sources                          | the same for a JSON file of the old format, with `skipped` (also kept on the run)                                                                                                                                |
| `GET /api/v1/vacancies/intake`                                                                                                       | sources                          | the caller's intakes                                                                                                                                                                                             |
| `GET /api/v1/vacancies/intake/:runId`                                                                                                | sources + parser + catalog       | the stage of each item (poll it)                                                                                                                                                                                 |
| `GET /api/v1/vacancies/intake/items/:rawId`                                                                                          | the three                        | one item                                                                                                                                                                                                         |
| `POST /api/v1/vacancies/intake/items/:rawId/text` `{ text }`                                                                         | sources                          | attach the text of an item that needs one                                                                                                                                                                        |
| `POST /api/v1/vacancies/intake/items/:rawId/retry`                                                                                   | sources or parser                | `needs_text`: read the link again; `failed`: parse again; else 409                                                                                                                                               |
| `GET /api/v1/vacancies` (filters as the catalog's), `GET /vacancies/facets` (the same filters)                                       | catalog                          | the list with filters, paging and `total`; facets of kind, role, primary technology, tags, remote, location and `aiRequirements`, each counted among what the other filters select                               |
| `GET /api/v1/vacancies/:id`                                                                                                          | catalog + sources + parser       | `VacancyView`: the catalog's card plus `raw` (the text it was parsed from, `newer` when sources has a later revision) and `parseReport`; a part whose service cannot be asked is null and named in `unavailable` |
| `GET /api/v1/vacancies/:id/versions/:version`, `POST .../close`, `POST .../reopen`                                                   | catalog                          |                                                                                                                                                                                                                  |
| `POST /api/v1/vacancies/:id/reparse`                                                                                                 | catalog, then parser             | 202 the new parse of the vacancy's newest text, with a new model call; 409 while one is under way                                                                                                                |
| `GET /api/v1/pool` (filters `status`, `group`, `fit`, `waiting`, `sameAs`, `q`, `sort`)                                              | tracker                          | the caller's pool with paging and `total`                                                                                                                                                                        |
| `POST /api/v1/pool` `{ vacancyId, … }`, `PATCH /api/v1/pool/:id` `{ baseRevision?, status?, group?, priority?, notes?, cvVariant? }` | tracker                          | add a vacancy of the base (409 with `applicationId` when it is there), change an application                                                                                                                     |
| `GET /api/v1/pool/applied-before?company=` or `?vacancyId=`                                                                          | tracker                          | the caller's applications to that company at or past `applied`                                                                                                                                                   |
| `GET /api/v1/pool/:id`                                                                                                               | tracker + generator              | `ApplicationView`: the application, its history, earlier applications to the company, the latest match that succeeded and one under way; `unavailable: [generator]` when it cannot be asked                      |
| `POST /api/v1/pool/:id/match` `{ force? }`                                                                                           | tracker, then generator          | 202 a match of the application's vacancy with the current profile; 409 while the application has no vacancy                                                                                                      |
| `POST /api/v1/pool/import` `{ source?, exportedAt?, rows, intake? }`                                                                 | sources, then tracker            | the owner's queue sheet: links to intake (runs of 200; with `intake: new`, only rows the pool has no raw item for), every row into the pool; budget 30 s                                                         |
| `GET /health/live`, `GET /health/ready`                                                                                              |                                  | ready reports the six services, none required                                                                                                                                                                    |

Stages of an intake item: `queued` → `fetched` or `needs_text` → `parsed` or `failed` → `in_catalog` or `duplicate`. A parse of an older revision does not count. `unavailable` in a progress answer names the parser or the catalog when they could not be asked.

## Time budgets

| Budget                       | Value                        | Where                                                                                    | When exceeded                                                                         |
| ---------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Whole request                | 10 s; 68 s for `cv.pdf`      | `RequestTimeoutInterceptor` via `RouteBudgetInterceptor` (`src/request-budget.ts`)       | 504 `TIMEOUT`; `http_server_request_timeouts_total`                                   |
| One call of a service behind | 8 s (66 s for the master CV) | `UPSTREAM_TIMEOUT_MS`, `MASTER_CV_UPSTREAM_TIMEOUT_MS` (`src/upstream/`, `src/profile/`) | 503 `UNAVAILABLE` naming the service; `gateway_upstream_calls_total{service,outcome}` |
| Request body                 | 1 MiB                        | the JSON and urlencoded body parsers (`BODY_LIMIT` in `src/app.setup.ts`), also chunked  | 413 `PAYLOAD_TOO_LARGE`                                                               |



## Docker

As in `nest-starter`, without a database or a migration Job: `docker build --secret id=npmrc,src=$HOME/.npmrc --build-arg APP_VERSION=$(git rev-parse HEAD) -t tailor-api-gateway .`; uid `10001`, read-only root filesystem, `PORT` 3000 in the image, metrics on 9464.

## CI

`.github/workflows/ci.yml`: `build.yml@v1.1.0` with `kind: api`, no service containers, `github-packages: true`; `pnpm verify`, the image, then `deploy-pr.yml@v1` on `master`. The required check is `ci / verify`.

## Deploy

Kind **api**, `components/internal`: only `tailor-web`'s server calls it (the web's `PROFILE_API_URL` becomes the gateway's address when the web moves to it). Its pods carry `nick-lukashik.com/api-client: "true"`; the six services and id-api list it as a caller. Secret `SOURCES_TOKEN` in `tailor-api-gateway-secrets`.

Conventions for agents and people: `AGENTS.md`; library rules: `.claude/rules/`.
