# Design Guide

This is the design system baseline. Update it only as a deliberate baseline change supported by an established product pattern, not to justify a local UI fix. See the [UI change guide](UI_CHANGE_STYLE_GUIDE.md) for implementation scope.

## Visual language

- Keep the interface minimal so writing and reading remain the focus. Remove elements that do not serve a clear purpose.
- Use semantic `surface`, `content`, `line`, `action`, and state tokens. Avoid hardcoded colors where a semantic token exists, and do not reintroduce legacy color or glass aliases.
- Use `bg-surface`, `bg-surface-page`, and `bg-surface-subtle` for hierarchy; `text-content`, `text-content-secondary`, and `text-content-hint` for emphasis.
- Primary actions use `bg-action`, `text-content-inverted`, and `hover:bg-action-hover`. Reserve success, warning, and danger colors for state.
- Use readable line heights and structural headings without excessive bold weight.
- Text uses Pretendard Variable, which BLEX serves itself as Pretendard's dynamic subset: a page downloads only the pieces that hold its characters, and text shows in the system font until they arrive. `packages/client/styles/fonts/pretendard/` holds `pretendardvariable-dynamic-subset.css` and `woff2-dynamic-subset/` from the `pretendard` package's `dist/web/variable`, unchanged, with its license; to update them, copy them again.

## Spacing and interaction

Use `rem` for explicit font sizes and `px` for fixed dimensions, spacing, borders, radii, and breakpoints. Use unitless line heights to scale with text. Use relative units when the value follows its container, viewport, or text metrics, such as `%`, `vw`, and `lh`. Tailwind's shared theme sets the spacing, container, radius, and breakpoint scales in pixels.

| Context | Baseline |
| --- | --- |
| Spacing | 8px grid, such as `p-4` and `gap-2` |
| Cards and modals | `rounded-2xl` (16px) |
| Dropdowns and popovers | `rounded-xl` (12px) |
| Buttons and inputs | `rounded-lg` (8px) |
| Tags and badges | `rounded-md` (6px) or `rounded-full` |
| Avatars and indicators | `rounded-full` |
| Interaction transitions | `duration-150`; entrances may use `duration-500` |
| Depth | Subtle borders and `shadow-subtle` |

Use radius to express hierarchy and density. Keep corners within the scale above. Interactive elements need visible hover, focus, and pressed feedback; motion should clarify a transition.

Use flat surfaces except for the floating bottom bars. Show an author's cover as a wide, level banner above the profile details. Keep its 3:1 ratio, with only the avatar overlapping its bottom edge by about half its size. Align the profile action with the avatar's lower half, just below the cover, and place the name, bio, and links on the page surface below them. When a cover is absent, start with the avatar and profile details without an empty banner.

On wide screens, split an author's pages into two columns aligned with the cover: who the author is on the left, and the tabs with their content on the right. On the overview, the left column holds the profile, notices, introduction, and yearly activity, and the right column holds posts and series. Keep the same cover and profile on every tab so that only the tab content changes. On narrow screens, show the notices and introduction above the tabs and the activity after the content. Keep page transitions immediate.

Use the shared opaque pill with `floating-bar-surface` for post actions and editor save bars. Separate action groups with `FloatingBarDivider`. In light mode, keep a small, crisp upper-left highlight and a subtle lower-right rim. In dark mode, keep a faint rim. Use an 8px gap between an icon and its count and 16px horizontal padding. Reserve translucent glass for small editor menus.

Align a series page with its post layout. Use the shared list row in `packages/client/src/features/discovery/list-rows.tsx` for post and series lists. Series rows show a stacked cover and their part count.

## Light and dark themes

- Tokens live in `packages/client/src/appearance/variables.css`; the adjacent `tailwind.css` maps them through `@theme inline` for public pages and React screens. Keep color values in the token file.
- Theme uses `html[data-theme="light|dark"]`. Follow system preference until the user chooses a theme; persist that choice in the `blex_theme` cookie. `packages/server/public/theme-init.js` applies the theme from the head before the stylesheet, so the first paint already matches; `packages/client/src/appearance/site-client.ts` keeps it in sync afterwards. Change both together.
- Keep runtime listeners and third-party UIs, including Monaco and charts, synchronized with theme changes.
- Prose and syntax highlighting use their semantic token groups in both themes.

## Mobile and accessibility

- Verify layouts at 375px and desktop widths. Keep reading pages spacious and management screens appropriately dense.
- Provide at least 44×44px touch targets. Increase the hit area of compact controls with `touch-target` (on a positioned element) instead of making every visible control large, and keep neighbors' areas from overlapping.
- Use clear pressed feedback, comfortable menu spacing, and inputs with enough height for touch (`h-12` as the baseline).
- Keep the mobile header focused on search, notifications, and the user menu.
- Every control the keyboard reaches shows the shared `:focus-visible` ring from `tailwind.css`. Change its shape when needed, but never remove it or replace it with a faint ring; text fields use a 1px `content-hint` ring and border instead, and borderless writing fields, such as a post's title and body, show only the caret.
- Name every dialog with `aria-labelledby`, mark the current page with `aria-current`, and smooth-scroll only through `scrollBehavior()` so reduced motion is respected.
- Give a popup the role its keys answer. A menu of actions opens onto its first item and answers the arrow keys, Home, End, and Esc; a search box with suggestions is a combobox whose arrows highlight rows while focus stays in the box; a popup of links that Tab walks through is a plain disclosure that marks the current choice with `aria-current`. Esc returns focus to the control that opened the popup.
- Inside the translucent editor menus, hover and selection use `bg-floating-glass-hover`; the subtle surface disappears there in dark mode.
- Verify keyboard focus, readable contrast, and the same screen in light and dark themes.
