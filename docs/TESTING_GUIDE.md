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

- Use `packages/server/test/fixtures/migrated-database.ts` when constraints, relationships, or mutations matter. `createMigratedDatabase` applies all shipped SQL migrations and creates a temporary database and media directory.
- Use `seedEditor`, `seedPost`, and `signIn` for common setup. The session helper supplies cookies, CSRF, and origin headers.
- Small schema fixtures are useful for focused read-only tests, but must not replace migration-backed coverage for writes.
- Close the Fastify app and database connections before removing temporary files. Never point tests at a developer's data or media directory.
- Assert status codes, bodies, headers, and persisted state. Cover unauthenticated access, another user's resources, and invalid input where relevant.
- `application-screens.test.ts` walks representative `/v1` responses and fails on any snake_case key. Add a new endpoint family there, and list a key in its allowlist only when an external service defines it.
- Keep tests independent of execution order. Avoid assertions about private calls, incidental markup, visual spacing, or CSS classes.
- Related-post race tests change a ranked winner before its details load and verify that private posts, deleted posts, and inactive authors are omitted.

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

To check a running instance instead, start a new instance with a temporary database, built web assets, and a setup token you can provide to the test, then run:

```sh
pnpm --filter @blex/client exec playwright install --only-shell chromium
BLEX_SETUP_TOKEN=your-setup-token pnpm test:smoke
```

The test creates the first administrator account, then checks signing out, signing back in, opening the mobile menu, keyboard editor commands, and keeping the author's text when the server rejects a publish. The editor opens from the site header in the same document, and unsaved edits, including a title typed before the series list arrives, ask before a header link or the back button leaves it. Media controls retain keyboard focus, and settings labels activate their controls. Screens render in the application's single React root and leave no element behind when the reader moves back to a public page. Signing out through the account menu before hydration clears signed-in storage. After hydration, signing out from settings preserves the visitor cache while clearing the account cache and settings draft. Signing out from a dirty editor clears the recovery draft even as the document unloads and keeps recent searches. The screen shows its error for malformed page JSON on direct visits and for an invalid screen name containing markup on in-app navigation. A screen that throws must show its error fallback, and in both cases the application must keep moving between pages. A direct visit with a missing screen runtime and an in-app visit with missing screen code each show a Korean error and recover on reload. When only a settings tab fails to load, another tab still opens. A toaster that fails to load or throws must leave the page, its typed text, and in-app navigation working. A post whose body gives an element an id that the browser also exposes on `window`, such as `blexHistory`, must keep in-app navigation working. Pinned-post choices support native radio arrow-key navigation and clear the selection when the search changes. The header's sign-in link follows the visitor's moves inside the application, and signing in through it returns to the page they were reading. Opening the Telegram tab in admin settings shows its title while its settings are still on the way. A notification toggle keeps the value the server has when its save fails, and the notification settings dialog closes by its translated name. Screen payload validation, including incorrectly typed permissions, is covered separately. [Screen props unit tests](../packages/client/test/screenProps.test.mjs).

The writing journey saves a draft with inline and cover images, reloads it, publishes it, recovers unsaved edits after a reload, updates the published post, and moves it to the trash and back. The restored public page loads the post's inline and cover images. Server tests cover public visibility of trashed posts and the image response type. The saved draft appears in the editor's draft list. The browser test also delays a real autosave request and verifies that edits typed while it is pending are subsequently saved. The checks cover mobile and desktop widths and reopen saved states to verify the content and images. These requests use the real server and database. `BLEX_SMOKE_URL` overrides the default `http://127.0.0.1:8040` target for `pnpm test:smoke`. Late responses after closing or reopening the list are covered separately. [Draft list unit tests](../packages/client/test/draftListLoader.test.mjs).

Settings list checks create real series, verify that Space activates a list item on key release, reorder through a separate keyboard drag handle, and open the edit menu at a mobile width. The list title remains available as a heading.

Focus checks cover adding tags, returning to the add button with Escape, leaving an empty tag field, and clearing a search. Entering search and moving backward or forward through search history must not grab input focus. Before the page hydrates, Cmd/Ctrl+K focuses the header search box. Esc dismisses its panel without clearing the query both before and after hydration, and a press with the panel closed clears the query. Theme checks preserve the preference between public pages and settings after reload, and follow the system when the cookie is absent. Cookie policy tests cover the one-year lifetime, site-wide path, SameSite setting, HTTPS-only Secure attribute, and deletion for the system preference. The rules for Escape, key repeat, and IME composition are covered separately. [Search Escape unit tests](../packages/client/test/quickSearchEscape.test.mjs).

## Migrations and CI

Verify schema changes on an empty SQLite database and a copy prepared with the [upgrade guide](UPGRADE_FROM_3.md). Cover constraint changes with representative data, including invalid duplicates where relevant. Until 4.0 ships, `0001_init` must match the output of the regeneration command in the [Backend Guide](BACKEND_GUIDE.md#database-changes).

[CI](../.github/workflows/CI.yml) runs the server build and tests, Prisma validation, web checks, browser smoke test, and fast release orchestration tests on PRs and main pushes. The manual [Release workflow](../.github/workflows/BUILD.yml) reuses these checks, then tests the same candidate image with 512 MiB and a browser on native AMD64 and ARM64 before publishing. See [Releasing BLEX](RELEASING.md) for the agent procedure and retry behavior.
