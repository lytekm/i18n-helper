# i18n Helper

`i18n-helper` keeps translations from slipping through when you call `t('...')` from `useTranslation` or `useTranslate`.

It watches JS and TS files, flags missing keys as diagnostics, offers Quick Fix actions, lets you add a missing translation directly from hover or a keybind, and can still prompt you right after save when that fits your flow.

## What it does

- Detects string literal calls like `t('Add Distribution List')`
- Resolves the namespace from `useTranslation('distributionLists')`, `useTranslation(['distributionLists'])`, `useTranslation({ ns: 'distributionLists' })`, or `useTranslate('distributionLists')`
- Marks missing source strings as warnings in the editor
- Offers Quick Fix actions for one key or every missing key in the current file
- Shows a hover action on missing keys so you can add just that translation in place
- Adds a keyboard shortcut to translate the key under your cursor
- Prompts on save so missing translations are harder to overlook without interrupting normal typing
- Updates the configured TypeScript translation file for each namespace

## Example workflow

```ts
const { t } = useTranslation('distributionLists');

return <h1>{t('Add Distribution List')}</h1>;
```

If `Add Distribution List` does not exist in the configured `distributionLists.ts` file:

1. The editor shows a warning on the key.
2. Hovering the key shows an `Add translation` action, or you can press `Ctrl+Alt+T` (`Cmd+Alt+T` on macOS) with the cursor on the key.
3. The input box opens for just that translation.
4. The extension writes the TypeScript entry for you.
5. Saving the file can still show an `Add now` prompt for any remaining missing keys.

## Configuration

Add settings like this to your workspace:

```json
{
  "i18n-helper.sourceLabel": "English text",
  "i18n-helper.targetLabel": "French text",
  "i18n-helper.defaultNamespace": "common",
  "i18n-helper.promptOnSave": true,
  "i18n-helper.hookNames": ["useTranslation", "useTranslate"],
  "i18n-helper.translationFiles": {
    "distributionLists": "src/translations/distributionLists.ts",
    "common": "src/translations/common.ts"
  }
}
```

## Commands

- `I18n Helper: Add Missing Translations`
- `I18n Helper: Add Translation at Cursor`
- `I18n Helper: Scan Workspace for Missing Translations`

## Notes

- The extension currently supports string literal calls like `t('English source text')`.
- Translation files are rewritten as a default-exported `translations` object when updated.
- If a translation file is missing, it is created automatically when you add the first translation.
