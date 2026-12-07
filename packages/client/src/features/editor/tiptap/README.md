# ~/features/editor/tiptap

## Localization

`TiptapEditor` works independently of the host application's i18n framework. Pass the active UI locale to load the editor's type-checked message catalog:

```tsx
<TiptapEditor locale={i18n.locale} name="content_html" />
```

English is the source language and fallback for missing translations. Korean is included as a built-in locale, and only the active non-English catalog is loaded. To add another built-in locale:

1. Copy the [English catalog](TiptapEditor/i18n/locales/en.ts).
2. Translate values without changing keys or `{placeholders}`.
3. Type the catalog as `Record<keyof typeof enEditorMessages, string>` so missing keys fail type-checking.
4. Register its dynamic loader in [messages.ts](TiptapEditor/i18n/messages.ts).

The provider loads the built-in catalog before mounting the editor. This avoids briefly showing English labels or recreating an editor that has already been initialized.

To add translations without changing this package, pass message overrides. Messages without overrides fall back to English:

```tsx
<TiptapEditor
    locale="fr"
    messages={{ 'code.copy': 'Copier le code' }}
    name="content_html"
/>
```

Editor interface labels belong in these catalogs. Post content, template names, captions, alt text, and other authored values must remain untouched.

## Host image picker

Hosts may supply `renderImagePicker` to replace the image command's native file chooser. The callback receives `onFiles`, `onImages`, `onDismiss`, and `onClose`. Pass selected files to `onFiles`, or image objects with a `url` to `onImages`, then dismiss the picker. Call `onClose` after the picker releases focus. The editor maps the opening selection through intervening transactions, restores it for insertion, and groups reused images into one undo step. Without a custom picker, the native image chooser remains available. Direct file drops and clipboard uploads do not open the picker.
