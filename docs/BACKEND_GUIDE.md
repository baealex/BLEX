# Backend Guide

BLEX uses Fastify, TypeScript, Prisma, and SQLite. `packages/server/src/main.ts` reads runtime configuration; `packages/server/src/app.ts` builds the application, and `packages/server/src/routes/index.ts` registers routes.

## Code layout

| Area | Location |
| --- | --- |
| Public pages and post queries | `packages/server/src/features/discovery/`, `packages/server/src/features/posts/public-post.ts`, `packages/server/src/features/posts/public-post-route.ts` |
| Login, sessions, OAuth, and two-factor authentication | `packages/server/src/features/auth/` |
| Post editing and collections | `packages/server/src/features/posts/authoring/`, `packages/server/src/features/series/` |
| Personal and administrator settings | `packages/server/src/features/account/`, `packages/server/src/features/site-admin/` |
| RSS, sitemaps, and public Markdown | `packages/server/src/features/discovery/feeds/` |
| Developer API and token scopes | `packages/server/src/features/developer-api/` |
| Notifications and webhook delivery | `packages/server/src/features/notifications/`, `packages/server/src/features/integrations/webhooks/` |
| Schema and migrations | `packages/server/prisma/` |
| One-time BLEX 3.14 import | `packages/server/src/compat/`, `packages/server/prisma/legacy/` |

## Request handling

- Routes parse HTTP input and return responses. Reuse server services for operations shared by HTML forms and HTTP APIs. Keep domain code in `features/<domain>`, shared helpers in `platform/`, and the one-time 3.14 import and verification in `compat/`.
- Handlers write `/v1` request and response fields in camelCase; no layer renames them. The Developer API keeps its public snake_case contract through `features/developer-api/wire-format.ts`. Names defined outside BLEX stay as written: OAuth parameters, Telegram and webhook payloads, and persisted values such as cookie names, password hash prefixes, and notification `messageParams` keys.
- Check authentication, role, ownership, and visibility on the server. Client-side checks help users navigate the interface; they do not enforce access control.
- Validate CSRF tokens on state-changing browser requests. Follow the existing scoped-token checks for the Developer API.
- Use explicit parameter and return types at module and API boundaries. Use English names in code.
- Keep initial page data in the SSR response. Render pages through `renderPage`, which calls the matching `*.page.tsx` in `packages/client`, for pages served by the shared React app.
- Sanitize post HTML with the existing post renderer. Serve private media only through routes that check access permissions.

## Public author profiles

Active editors have public profiles, series pages, author feeds, and activity endpoints. Readers can change their display name in account settings and continue to manage their account, language, notifications, and subscriptions. Comments by readers show their username and the default avatar. Profile details are retained when an editor is demoted and become visible again on promotion. A post is public only if its author is an active editor.

## Database changes

- Use the Prisma model API for all database access. Raw SQL needs a documented reason: Prisma must be unable to express it, the query lives in the feature's `data/` directory, and the PR description explains why. Today only SQLite `PRAGMA` statements qualify.
- When raw SQL is justified, bind values through Prisma's tagged templates. Never interpolate user input into SQL text.
- Keep existing migrations unchanged. The 3.14 importer uses `0001_init` as its baseline before applying later migrations. Update `schema.prisma` and generate a new migration against a development database.

  ```sh
  DATABASE_URL=file:/absolute/path/to/dev.sqlite3 pnpm --filter @blex/server exec prisma migrate dev --create-only --name describe-change
  ```

  Review the generated SQL for data changes before applying it.
- Prisma stores dates as epoch milliseconds. Pass `Date` objects to queries and format dates at the response edge with `platform/date-format.ts`.
- Use transactions when an operation changes related rows or queues notifications and webhooks.
- Verify migrations against both an empty database and an upgraded database copy. Preserve valid data and relationships when adding constraints.
- Apply migrations with `DATABASE_URL=file:/absolute/path/to/db.sqlite3 pnpm db:migrate`. Build first when using the database verification CLI.

The Developer API reference is served at `/api/developer/v1/docs`.

Developer API request validation, inferred input types, and response serialization use the TypeBox definitions in `packages/server/src/features/developer-api/schemas.ts`. Connect routes with `developerRouteOptions`; `@fastify/swagger` generates `/api/developer/v1/openapi.json` from the registered routes. Do not maintain a separate OpenAPI JSON snapshot. The wire-format adapter preserves public snake_case fields while services use camelCase. Token scopes, ownership, rate limits, and write-only receipts remain enforced by the existing services.

The quickstart is a React SSR view in `packages/client/src/features/developer-api/quickstart.tsx`. Its commands come from the server's `examples.ts` and are executed against a temporary server in both languages by the documentation tests. Those tests require `curl` on PATH. The quickstart's text lives in the client's PO catalogs under `developer.` IDs; the reference and API errors use `developerText()`, with Korean translations under `developer.` IDs in `data/ui-messages.ko.json`. Documentation and API errors use `platform/locale.ts`; see the [Translation Guide](TRANSLATION_GUIDE.md).

## Refactoring and testing

The author cover library is separate from the administrator media library. It queries only `Post.image` for the authenticated editor's non-trashed posts and drafts, including hidden posts and covers without an upload record. SQL groups duplicate cover paths and pages 24 items; a bounded follow-up selects the latest matching post title. It never reads or parses `PostContent`, scans media folders, or returns all use records. The `(authorId, deletedAt, image, updatedAt)` index supports the cover queries and exact cover ownership lookup. Existing cover columns need no data backfill. Cover validation permits either an upload owned by the editor or an image already used as a cover in their posts. Body-only references do not grant this fallback. Reuse keeps the file URL and upload record. Administrator deletion checks still cover comments, profiles, revisions, and other uses.

Telegram notification and test delivery share acknowledgement validation and safe failure classification. `TelegramDeliveryState` retains one recent attempt and the last success per account after queue cleanup. Results are bound to the current encrypted connection and attempt, so reconnecting or an older request finishing cannot replace newer results. The test endpoint sends only to the authenticated account's stored destination, checks CSRF, and reserves a persistent one-minute cooldown before network access. Ordinary notifications retain their bounded queue retries; a failed test is retried only by an explicit request after its cooldown. Status reads never send a message. The result records Telegram's acceptance, not the recipient's receipt or read state.

Preserve routes, response envelopes, URLs, and session behavior during refactors; see [Backend Compatibility](BACKEND_COMPATIBILITY.md). Test observable outcomes, including persisted state and denied access. Mock external services used to deliver notifications or webhooks.

Run `pnpm test` and `pnpm type-check`. See [Testing Guide](TESTING_GUIDE.md) for focused commands and fixtures, and [Translation Guide](TRANSLATION_GUIDE.md) for localized messages.
