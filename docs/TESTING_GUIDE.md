# Testing Guide

Test behavior that can break: persistence, permissions, visibility, state transitions, and error handling. Test through HTTP routes using a temporary SQLite database where possible. Mock external network services rather than internal business logic.

## Review test coverage

1. Name the regression and its observable consequence. Identify the assertion that would fail when the behavior breaks.
2. Check existing coverage of that failure. Extend a nearby test when it can cover the new case. Use existing coverage for refactors that preserve the contract.
3. Choose the smallest test layer that can reproduce the failure and observe its consequence.

| Layer | What it should prove | BLEX example |
| --- | --- | --- |
| Unit | An input, transformation, or state transition has the expected result | Setting a theme writes the correct cookie scope, lifetime, and security attributes |
| API or integration | A request enforces a contract or leaves the correct state in SQLite | A request from another account cannot read or modify a private post |
| Browser | An outcome depends on real browser behavior or a critical journey across the client and server | Text typed while an autosave is pending is still there after reloading the editor |

Keep browser checks focused on outcomes such as visible content, keyboard focus, navigation, and data recovered on reload. For a browser test about persistence or authorization, use the real local server and database. Use an intercepted response when a specific delay or failure is part of the scenario, and wait for an observable event or state.

For new or expanded browser scenarios, show which assertion fails against the known broken version or after temporarily reintroducing the fault in a local copy. Keep the test and its fixtures the same across both runs. Record that result and the passing result in the PR. For a case that is impractical to reproduce, state the limitation and describe the evidence available. A startup or fixture failure does not demonstrate a regression in the feature.

The required application check uses the PR's **Browser test evidence** section. Give every newly registered smoke scenario a `#### <exact scenario name>` heading and fill in its observable outcome, the reason it needs a browser, the closest existing tests, the assertion that catches the regression, and the passing check. Give browser changes that add no scenario the same evidence directly under **Browser test evidence**. When reducing or removing coverage, identify the remaining check that catches the same failure or the requirement that was retired.

New unit or API test files require a **Test coverage** section that names the regression, observable impact, and gap in the closest existing tests. For several new files, record this under a `#### <repository-relative path>` heading for each file. Prefer extending a nearby test when it can catch the failure with the same setup. In review, check whether the cited assertion catches the stated regression and whether a smaller layer can reproduce it. CI checks the evidence fields and matches smoke scenario names. Editing the PR description reruns the check.

`pnpm check:test-changes` checks local changes for added `waitForTimeout()` calls in browser tests. Pass a Git base such as `pnpm check:test-changes origin/main` to include branch commits. Wait for an observable state or response. `pnpm lint` rejects focused and skipped tests in the test suites.

When reviewing existing tests, classify each scenario by the failure it catches:

- **Keep** when it catches a meaningful failure without duplicating another test at the same boundary.
- **Narrow or move** when a smaller scenario or a lower layer can detect the same failure. Keep any browser assertion that still proves a distinct user-visible outcome.
- **Merge or remove** when a retained test already fails for the same regression, or the tested requirement was retired. Name the retained test or the retired requirement in the review.

Keep the browser check that a theme preference survives navigation and reload. The unit test owns the exact cookie attributes. [Browser theme check](../packages/client/scripts/browser-smoke.mjs), [theme cookie unit test](../packages/client/test/themeCookie.test.mjs).

## Server tests

The suite lives in `packages/server/test/` and uses Node's test runner, Fastify `app.inject`, and SQLite fixtures.

Run from the repository root using the pnpm version declared in `package.json`:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm type-check
```

`pnpm test` builds the server and its browser entry points, then runs `packages/server/dist/test/*.test.js`. For a focused run:

```sh
pnpm build
node --test packages/server/dist/test/public-discovery.test.js
node --test --test-name-pattern='sitemap' packages/server/dist/test/public-discovery.test.js
```

## Fixtures and assertions

- Set up and reach test databases through `packages/server/test/support/database.ts`. `createMigratedDatabase` applies all shipped SQL migrations and creates a temporary database and media directory. `temporaryDirectory` creates any other scratch directory and removes it. `openPrisma` connects the way the application does; pass `pooled: true` only when a test needs concurrent queries.
- Use `seedEditor`, `seedPost`, and `signIn` from `packages/server/test/fixtures/migrated-database.ts` for common setup. The session helper supplies cookies, CSRF, and origin headers.
- Seed and inspect with `node:sqlite` only while no application code can write the database. `app.inject` requests finish before the test continues, so reads between requests are safe. While a listening app runs background work, such as the image backfill, read through `openPrisma` and wait with `waitFor`. `node:sqlite` and Prisma each bundle their own SQLite, and in one process neither sees the other's locks.
- Small schema fixtures are useful for focused read-only tests, but must not replace migration-backed coverage for writes.
- Close the Fastify app and database connections before removing temporary files. Never point tests at a developer's data or media directory.
- Assert status codes, bodies, headers, and persisted state. Cover unauthenticated access, another user's resources, and invalid input where relevant.
- `application-screens.test.ts` walks representative `/v1` responses and fails on any snake_case key. Add a new endpoint family there, and list a key in its allowlist only when an external service defines it.
- Keep tests independent of execution order. Avoid assertions about private calls, incidental markup, visual spacing, or CSS classes.

See [Backend Compatibility](BACKEND_COMPATIBILITY.md) for the test files covering each public contract. Visibility changes must cover HTML, Markdown, discovery endpoints, and RSS together.

## Web, UI, and editor checks

Run from the repository root after installing dependencies:

```sh
pnpm i18n:check
pnpm lint
pnpm type-check
pnpm test:client
pnpm build:client
pnpm check:entry-budgets
```

Editor and web logic tests live in `packages/client/test/` and use Node's test runner. Use browser checks for behavior that needs real DOM APIs, built assets, or navigation. Avoid adding browser tests for pure logic or visual preferences.

Run the browser smoke test against an automatically managed local instance after building the server and browser assets:

```sh
pnpm build
pnpm --filter @blex/client exec playwright install --only-shell chromium
pnpm test:browser
```

The runner creates a temporary database, media directory, setup token, and local server, then removes them after the check. It does not use a developer's database.

The managed runner also simulates Telegram's external fetch responses in its temporary server process. The Telegram delivery journey uses real authenticated application APIs and persisted rows, with no messages sent to Telegram. The standalone `test:smoke` command excludes this fixture-dependent journey.

To check a running instance, use a temporary database with built assets and a fresh setup token. `BLEX_SMOKE_URL` defaults to `http://127.0.0.1:8040`.

```sh
BLEX_SETUP_TOKEN=your-setup-token pnpm test:smoke
```

The [browser smoke test](../packages/client/scripts/browser-smoke.mjs) covers navigation, focus, and recovery when client code fails. The [writing journey](../packages/client/scripts/editor-publishing-smoke.mjs) saves, publishes, and restores a post using the real server and database. It also checks that edits made during an in-flight autosave survive a reload.

Keep detailed cases in the test files. For example, the browser checks that a saved draft appears in the editor, and the [draft-list unit tests](../packages/client/test/draftListLoader.test.mjs) check response ordering.

## Migrations and CI

Verify schema changes on an empty database and a copy upgraded from existing data. Use representative rows when checking constraints. Follow the [migration procedure](BACKEND_GUIDE.md#database-changes) and [3.14 upgrade guide](UPGRADE_FROM_3.md).

[CI](../.github/workflows/CI.yml) runs application and browser checks on PRs and main. The [release workflow](RELEASING.md) also verifies the candidate container before publishing.
