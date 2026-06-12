# i18n Helper

`i18n-helper` keeps translations from slipping through when you call `t('...')` from `useTranslation` or `useTranslate`.

It watches JS and TS files, flags missing keys as diagnostics, offers Quick Fix actions, and can prompt you right after save to add the missing copy before you move on.

## What it does

- Detects string literal calls like `t('Add Distribution List')`
- Resolves the namespace from `useTranslation('distributionLists')`, `useTranslation(['distributionLists'])`, `useTranslation({ ns: 'distributionLists' })`, or `useTranslate('distributionLists')`
- Marks missing source strings as warnings in the editor
- Offers Quick Fix actions for one key or every missing key in the current file
- Prompts on save so missing translations are harder to overlook without interrupting normal typing
- Updates the configured TypeScript translation file for each namespace

## Example workflow

```ts
const { t } = useTranslation('distributionLists');

return <h1>{t('Add Distribution List')}</h1>;
```

If `Add Distribution List` does not exist in the configured `distributionLists.ts` file:

1. The editor shows a warning on the key.
2. Saving the file shows an `Add now` prompt.
3. Choosing it opens an input box for the translated value.
4. The extension writes the TypeScript entry for you.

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
- `I18n Helper: Scan Workspace for Missing Translations`

## Notes

- The extension currently supports string literal calls like `t('English source text')`.
- Translation files are rewritten as a default-exported `translations` object when updated.
- If a translation file is missing, it is created automatically when you add the first translation.
