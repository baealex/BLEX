# Frontend Guide

BLEX renders pages with React on the server and uses a shared TanStack Router application for browser navigation. The React screens, settings, admin settings, search, and the post editor, come from the server screen host and render in the same application tree.

## Code layout

| Area | Location |
| --- | --- |
| Shared app document, frame, and navigation | `packages/client/src/application/` |
| Public layout, theme, and styles | `packages/client/src/appearance/` |
| Login and reader interactions | `packages/client/src/features/auth/ui/`, `packages/client/src/features/engagement/ui/` |
| Web host and browser configuration | `packages/server/src/application/screen-host/` |
| Client routes, where each URL is a file | `packages/client/src/routes/` |
| Types for the data each server-rendered page receives | `packages/contracts/src/` |
| Screens and feature code | `packages/client/src/features/<domain>/` |
| Shared UI primitives | `packages/client/src/ui/` |
| Tiptap editor | `packages/client/src/features/editor/tiptap/` |

The client package builds browser assets under `packages/server/dist/client/`, served at `/assets/ui/`, and server views under `packages/server/dist/ssr/`. The application loads `src/screen-runtime.tsx` on screen pages. The build checks that public entry points keep screen-only code out and share dependencies with screens.

Public pages and screens share the styles in `packages/client/src/appearance/`. Screen scrolling, media transitions, and print styles live in `packages/client/styles/main.scss`. The server reads hashed site and font stylesheet URLs from the build manifest so pages and styles stay in sync. Stable URLs for older documents are registered in [site-assets.ts](../packages/server/src/platform/site-assets.ts).

## Routes

Add client URLs under `packages/client/src/routes/`.

- A `*.page.tsx` file renders on the server. Its server route loads data and calls `renderPage` with the file path as its ID. Define its props in `packages/contracts/src/pages.d.ts`.
- A browser route declares its path, access guard, and lazy page. Put page logic in `features/<domain>/`.
- Vite regenerates `src/routeTree.gen.ts`. Commit the generated file and make changes in the route files.

## Rendering and hydration

### Server-rendered pages

Treat the JSON under `<body>` as data visible to anyone who can access the page. Build it field by field and include only values the viewer needs. Read authored content from the rendered markup. Read setup and password reset tokens from their existing form fields. Include the viewer's own CSRF token only where a form needs it.

Load page code on demand. Preserve the server markup and pending input when it arrives late or fails. Keep server-rendered links and forms usable without the page module.

### Screen host

The server sends a loading status and `blex-screen-page-data`. The screen runtime validates the data, then loads the screen module and its locale catalog inside the shared React tree. Keep failure feedback and the reload action in the page language. A settings tab can fail independently while the sidebar and other tabs still work. The `/assets/blex/screen.js` compatibility route lets tabs from earlier releases reload after an update.

Persisted React Query cache keys include the viewer, language, and time zone. Clear signed-in caches and recovery drafts at sign-out, including after navigation or document unload, when an open screen can have written them again. Keep signed-out data such as recent searches. The key rules live in [query-cache-key.ts](../packages/client/src/lib/query-cache-key.ts) and [signed-in-drafts.ts](../packages/client/src/lib/signed-in-drafts.ts).

### Shared behavior

- Missing profile images use `/resources/avatars/{username}.svg`: the user's initial on a color derived from their username. Use the avatar URL helpers so headers, profiles, posts, comments, search, subscriptions, and settings share the same fallback. Uploaded profile images keep their existing URLs.
- Authors can use **Profile → Delete profile picture** to remove their profile picture; their initial appears automatically. Deletion is available only while a picture is uploaded. The retired `default-avatar.jpg` URL redirects to an initial avatar; the photo is no longer shipped.
- The sign-up page and the sign-in dialog use the hCaptcha loader in `features/auth/ui/hcaptcha.ts`. The application renders the page's widget once its API is ready and leaves its DOM intact during hydration; the dialog renders its own widget and removes it when it closes.
- The author introduction editor restores input and waits for Hangul composition to finish before hydration. Its form keeps the writer's text when editor code fails to load.
- `application/prompts.tsx` hosts shared notices and the sign-in dialog in `features/auth/ui/auth-dialog.tsx`. Links with `data-blex-login-prompt` open it to sign in or sign up without leaving the page, and their `href` still leads to the sign-in or sign-up page. The page and the dialog share the forms in `features/auth/ui/`. Keep the toaster in its own error boundary so an unavailable toaster does not interrupt navigation or erase input.
- In **Sign-in settings → Sign-up protection**, administrators can turn off **Allow email signup** to require Google, GitHub, or an author invite for new accounts. Email signup is on by default. When both social providers are unavailable, public signup is closed and author invite links still open the form. Existing members can continue signing in with their passwords or using password reset links.

## Pages and browser behavior

- Use `renderApplicationDocument` from a `*.page.tsx` file for pages in the main application so direct visits receive server-rendered HTML and internal navigation uses the app router.
- Include the initial content and metadata in the server response. Avoid a second browser request for data already needed to render the page.
- Initialize browser features when their route loads. Remove event listeners, disconnect observers, and destroy editor instances when navigating away.
- Moves within the application do not fire `beforeunload`. A screen that warns about unsaved edits also blocks the history the application shares with screens, `application/history.ts`, and returns its warning from `enableBeforeUnload` so the application leaves form posts to the browser while it applies. That history lives in the module rather than on `window`, where an element id in authored HTML could take its name.
- Keep browser-only APIs out of server render paths. Load large editor and interaction modules when the relevant screen needs them.
- Keep forms, focus, keyboard navigation, loading feedback, and error states usable. Check direct visits, internal navigation, and back/forward behavior.
- The header has one sign-in link. It opens the sign-in dialog, where visitors can also switch to sign-up, and returns to the page it is on. The server renders each page with its own path, checked as the sign-in page checks `next`, so the link follows moves inside the application. The sign-in, sign-up, first administrator, and password reset pages leave `next` out, so their header link goes to the sign-in page instead.
- `appearance/site-client.ts` answers the site menus, the theme button, and the header search box's Esc and Cmd/Ctrl+K in the capture phase, before and after the page hydrates. The search box reports when it hydrates and keeps its panel closed if Esc closed it before then; Esc closes its panel through an event the box handles synchronously.

## Components, state, and requests

- Keep props and API boundaries typed. Prefer composition and existing shared controls over new configurable component systems.
- Decode screen-host JSON as `unknown` and validate it with `components/screen-props.ts` before rendering: `parseScreenPage` for the page around the screen and `parseScreen` for its props. Keep the screen name paired with its component props, and update the parser when a screen's inputs change.
- Put shareable filters and pagination in the URL; keep transient form and interaction state local.
- Follow the request pattern used by the code you are changing. The main app uses browser `fetch` and forms; web screens use their existing Axios client, React Query, and form libraries.
- Read the current CSRF cookie when sending browser API requests. Signing in in another tab can rotate it while an open page still holds an earlier form token. Check API error responses before consuming their bodies.
- Keep editor save, publish, update, and browser-backup failures beside the bottom actions on desktop and mobile. Open the reason without taking focus from the writer, retain the failure indicator when details are closed, and retry the failed operation without discarding input. Preserve explicit API reasons and distinguish network, sign-in, access, and server failures when no reason is supplied.
- Show server-confirmed save times from draft acknowledgements and restore them when reopening a draft. Edits made during an active save remain pending. A published post's browser backup is separate from its server version; report backup failures and show success only after storage accepts the snapshot.
- Post cover controls open a compact picker for a single uploaded file or an existing cover from the author's posts and drafts. Search uses every matching cover post title, with the most recently updated matching title shown on the card. The body image command opens an upload-first picker with a separate used-images tab backed by the persisted post-image index. It supports multiple uploaded files or reused images, title search, bounded pagination, and a preparing state that rechecks until backfill completes. Reused images are inserted at the saved editor selection without another upload, and one undo removes the inserted batch. Direct body file drops and paste retain their immediate upload behavior; other reusable editor hosts keep the native file chooser unless they provide their own picker. Reused covers persist through draft saves, publishing, updates, and browser edit recovery. The picker has no preview sidebar or usage-detail view. The body picker waits for the verified existing-data backfill before serving reused images; uploading new files stays available during preparation.
- Telegram settings separate the account connection, site delivery availability, and recent delivery result. Use the shared settings cards, label/value rows, and buttons. Preserve the last successful delivery when a later attempt fails, show retry and cooldown states, and keep notification-list summaries consistent. Polling only reads status; sending a test requires an explicit action and moves focus to its result without interrupting later user interactions.
- React Compiler runs on screen code only. Public page modules stay outside it, and the build fails if public pages load compiled code. Do not assume it is enabled for public pages, or add memoization without a measured need.

## Styling and translation

Use semantic Tailwind tokens and follow the [Design Guide](DESIGN_GUIDE.md) and [UI Change Style Guide](UI_CHANGE_STYLE_GUIDE.md). Keep screen-specific CSS close to the feature.

Use the server-selected document language. Activate its catalog before hydration and the destination catalog before internal navigation. Follow the [Translation Guide](TRANSLATION_GUIDE.md) for locale priority, the public and screen message APIs, and updates to catalogs.

## Development and checks

Follow the [local development setup](DEV_CONVENTION.md#local-development). `pnpm dev` and `pnpm build` build the public pages and the screens together. `pnpm dev:client` runs Vite directly on port 8100 with its built-in file watcher.

Run `pnpm test` and `pnpm type-check` for changes to the main application. The client type check covers browser code and all Vite/Lingui configuration files. For web changes, use the workspace commands in the [Testing Guide](TESTING_GUIDE.md).
