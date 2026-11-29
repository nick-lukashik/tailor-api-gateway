# AGENTS.md

`tailor-api-gateway`: the single entry of the web into Tailor. It checks the person, passes requests to tailor-api-profile, -sources, -parser, -catalog, -tracker and -generator and joins their answers for a screen; it owns nothing, has no database and no business rule. The human-facing description is `README.md`.

## Commands

- `pnpm install`: dependencies (Node 26, pnpm 12; versions pinned exactly). `@nick-lukashik/auth` comes from GitHub Packages.
- `pnpm env:local`: `.env` from `.env.example`; `pnpm dev`: build, `tsc --watch` and `node --watch`.
- `pnpm verify`: lint + typecheck + build + test. It must be green before you hand work over; report the command and its actual result.
- `pnpm test:unit`, `pnpm test:int` (stand-ins for id-api and the six services; no Docker). Tests only through `vitest run`, never watch.
- `pnpm format`: Biome with fixes.

## Structure

- `src/main.ts`, `src/app.module.ts`, `src/app.setup.ts`, `src/config/`, `src/common/` (http, health, metrics, logging, openapi, context; no database), `src/request-budget.ts`, `src/access/`: as in tailor-api-profile.
- `src/upstream/`: `upstream.client.ts` (calls of the services: token and request id passed on, their errors passed back, readiness and the metric), `bearer.ts` (the caller's header), `documented.ts` (a schema that documents a body without validating it).
- `src/contracts/`: copies of the services' Zod schemas, for OpenAPI and types only (`profile/`, `sources.schemas.ts`, `parses.schemas.ts`, `catalog.schemas.ts`, `vacancy-format.ts`, `apply-form.ts`, `tracker/`, `generator/`: matches and CVs). Refresh a copy when its service changes.
- `src/profile/`: the profile routes, passed through. `src/intake/`: `stage.ts` (an item's stage from the three services, pure), `intake.service.ts`, `intake.controller.ts`. `src/vacancies/`: the list, facets, the card and the re-parse. `src/pool/`: the pool of tailor-api-tracker with the matches of tailor-api-generator (`pool.service.ts`: only the order of calls and joins; `readiness.ts`: the generator's readiness and stale flags of rows; `rebuild.service.ts`: building stale parts anew in their order, sent applications never); `agenda.controller.ts` and `agenda.service.ts`: the day, the funnel and its records, interviews, tasks, follow-ups, settings and the links waiting for a text (registered before the pool's `:id` routes).
- `test/`: `services.ts` (a stand-in for a service behind), `harness.ts`, `identity.ts`, integration tests per area.

## Conventions

- Code style is Biome's (`biome.json`): 4 spaces, single quotes, no `;`, lines up to 120 characters, objects and arrays always expanded, operators at the start of a wrapped line, `type` over `interface`, `string[]`, kebab-case file names. Run `pnpm format` after edits.
- ESM: relative imports end in `.js`. Injectable classes are imported as values, not `import type` (DI reads `emitDecoratorMetadata`). Non-classes go through a `Symbol` token (`DB`, `PG_POOL`).
- Controllers are thin: the schema on the parameter (`@Body({ schema })`, `@Query({ schema })`), a service call. SQL lives only in `*.repository.ts`.
- The contract is described by Zod schemas in `<feature>.schemas.ts` with `.meta({ id })`; OpenAPI (`/openapi.json`) is built from them. Responses through `@ApiOkResponse({ standardSchema })`, errors through `@ApiErrors(...)`.
- No business rule here: validation, states and decisions belong to the service that owns the data. A body goes to the service as it came (`documented(schema)` only describes it in OpenAPI); the service's 400 is the answer.
- Joins tolerate a service that cannot be asked: its part is null or behind, and the answer names it in `unavailable`. Only the service the route is about may fail the request.
- Never forward a header other than `authorization`, `accept`, `content-type` and `x-request-id`. The service token of sources is used only to read the raw text of a vacancy of the shared base; the generator's only to ask the readiness of the verified caller's applications (`userId` from the token, never from the request).
- Degradation: readiness requires nothing; each service is a degradable check.
- Migrations: compatible with the code that is running (add → switch → remove, over separate releases), forward only, no long-locking DDL mixed into a feature migration, backfills as batched jobs ("Migrations" in `README.md`).
- A new environment variable: `src/config/env.ts` → a group in `src/config/config.ts` → `.env.example`. Secrets have no `.default()`.
- Logs: pino JSON, only `Logger` from `@nestjs/common`; the object first, a constant message. Secrets, tokens and personal data are never logged.
- English everywhere: code, comments (short and rare) and docs.
- No secrets, real IPs or e-mail addresses in files (examples use `example.com`).

## Library rules

Short rules for each library, checked against the installed versions. Read the relevant file before changing code in that area.

- `.claude/rules/nestjs.md`: NestJS 12, @nestjs/config, terminus, swagger (NestJS llms.txt).
- `.claude/rules/zod.md`: Zod 4 (Zod llms.txt).
- `.claude/rules/pino.md`: pino 10 and nestjs-pino 5 (docs summary).
- `.claude/rules/prometheus.md`: @prometheus-io/client (docs summary).
- `.claude/rules/vitest.md`: Vitest 5 (Vitest llms.txt and its guide for AI agents).
- `.claude/rules/biome.md`: Biome 2 (docs summary).
