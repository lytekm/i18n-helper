import * as path from "node:path";
import * as ts from "typescript";
import * as vscode from "vscode";

export const DIAGNOSTIC_SOURCE = "i18n-helper";

export interface TranslationOccurrence {
  key: string;
  namespace: string;
  functionName: string;
  range: vscode.Range;
}

export interface MissingTranslation extends TranslationOccurrence {
  translationFile?: vscode.Uri;
}

export interface ExtensionConfig {
  enabled: boolean;
  promptOnSave: boolean;
  defaultNamespace: string;
  hookNames: string[];
  translationFiles: Record<string, string>;
  sourceLabel: string;
  targetLabel: string;
}

interface TranslationContext {
  workspaceFolder: vscode.WorkspaceFolder;
  config: ExtensionConfig;
}

type TranslationTable = Record<string, string>;

export function getConfig(): ExtensionConfig {
  const config = vscode.workspace.getConfiguration("i18n-helper");

  return {
    enabled: config.get<boolean>("enabled", true),
    promptOnSave: config.get<boolean>("promptOnSave", true),
    defaultNamespace: config.get<string>("defaultNamespace", "common"),
    hookNames: uniqueStrings(
      config.get<string[]>("hookNames", ["useTranslation", "useTranslate"]),
    ),
    translationFiles: sanitizeTranslationFiles(
      config.get<Record<string, string>>("translationFiles", {}),
    ),
    sourceLabel: config.get<string>("sourceLabel", "Source text"),
    targetLabel: config.get<string>("targetLabel", "Translation"),
  };
}

export async function findMissingTranslations(
  document: vscode.TextDocument,
): Promise<MissingTranslation[]> {
  const context = getTranslationContext(document.uri);
  if (!context || !context.config.enabled) {
    return [];
  }

  const occurrences = extractTranslationCalls(document, context.config);
  const missing: MissingTranslation[] = [];

  for (const occurrence of occurrences) {
    const translationFile = getTranslationFile(context, occurrence.namespace);
    if (!translationFile) {
      missing.push({ ...occurrence });
      continue;
    }

    const translations = await readTranslationFile(translationFile);
    if (translations && occurrence.key in translations) {
      continue;
    }

    missing.push({ ...occurrence, translationFile });
  }

  return dedupeMissingTranslations(missing);
}

export function extractTranslationCalls(
  document: vscode.TextDocument,
  config: ExtensionConfig,
): TranslationOccurrence[] {
  const sourceFile = ts.createSourceFile(
    document.fileName,
    document.getText(),
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(document.fileName),
  );
  const translationFns = new Map<string, string>();
  const occurrences: TranslationOccurrence[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) {
      registerTranslationBinding(node, config, translationFns);
    }

    if (ts.isCallExpression(node)) {
      const occurrence = getTranslationOccurrence(
        node,
        translationFns,
        document,
      );
      if (occurrence) {
        occurrences.push(occurrence);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return occurrences;
}

export async function ensureTranslation(
  document: vscode.TextDocument,
  translation: MissingTranslation,
): Promise<boolean> {
  const context = getTranslationContext(document.uri);
  if (!context) {
    return false;
  }

  const translationFile = getTranslationFile(context, translation.namespace);
  if (!translationFile) {
    void vscode.window.showWarningMessage(
      `No translation file is configured for namespace "${translation.namespace}".`,
    );
    return false;
  }

  const defaultValue = await getSuggestedTranslation(translation.key);
  const translatedValue = await vscode.window.showInputBox({
    prompt: `Add ${context.config.targetLabel.toLowerCase()} for ${translation.namespace}`,
    value: defaultValue,
    ignoreFocusOut: true,
    placeHolder: `${context.config.sourceLabel}: ${translation.key}`,
    validateInput: (value) =>
      value.trim().length === 0
        ? `Enter a ${context.config.targetLabel.toLowerCase()} or press Escape to cancel.`
        : undefined,
  });

  if (translatedValue === undefined) {
    return false;
  }

  await upsertTranslationValue(
    translationFile,
    translation.key,
    translatedValue.trim(),
  );
  return true;
}

export async function scanWorkspace(): Promise<
  Map<string, MissingTranslation[]>
> {
  const files = await vscode.workspace.findFiles(
    "**/*.{ts,tsx,js,jsx}",
    "**/{node_modules,dist,out}/**",
  );
  const missingByFile = new Map<string, MissingTranslation[]>();

  for (const file of files) {
    if (isConfiguredTranslationFile(file)) {
      continue;
    }

    const document = await vscode.workspace.openTextDocument(file);
    const missing = await findMissingTranslations(document);
    if (missing.length > 0) {
      missingByFile.set(file.fsPath, missing);
    }
  }

  return missingByFile;
}

function getTranslationContext(
  uri: vscode.Uri,
): TranslationContext | undefined {
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
  if (!workspaceFolder) {
    return undefined;
  }

  return {
    workspaceFolder,
    config: getConfig(),
  };
}

function getTranslationFile(
  context: TranslationContext,
  namespace: string,
): vscode.Uri | undefined {
  const relativePath = context.config.translationFiles[namespace];
  if (!relativePath) {
    return undefined;
  }

  return vscode.Uri.file(
    path.resolve(context.workspaceFolder.uri.fsPath, relativePath),
  );
}

function registerTranslationBinding(
  declaration: ts.VariableDeclaration,
  config: ExtensionConfig,
  translationFns: Map<string, string>,
): void {
  const initializer = declaration.initializer;
  if (
    !initializer ||
    !ts.isCallExpression(initializer) ||
    !isHookCall(initializer, config.hookNames)
  ) {
    return;
  }

  const namespace =
    extractNamespaceFromCall(initializer) ?? config.defaultNamespace;

  if (ts.isIdentifier(declaration.name)) {
    translationFns.set(declaration.name.text, namespace);
    return;
  }

  if (!ts.isObjectBindingPattern(declaration.name)) {
    return;
  }

  for (const element of declaration.name.elements) {
    if (!ts.isIdentifier(element.name)) {
      continue;
    }

    const propertyName =
      element.propertyName && ts.isIdentifier(element.propertyName)
        ? element.propertyName.text
        : element.name.text;

    if (propertyName === "t") {
      translationFns.set(element.name.text, namespace);
    }
  }
}

function getTranslationOccurrence(
  call: ts.CallExpression,
  translationFns: Map<string, string>,
  document: vscode.TextDocument,
): TranslationOccurrence | undefined {
  if (!ts.isIdentifier(call.expression)) {
    return undefined;
  }

  const namespace = translationFns.get(call.expression.text);
  if (!namespace) {
    return undefined;
  }

  const firstArg = call.arguments[0];
  const key = firstArg ? getLiteralString(firstArg) : undefined;
  if (!key) {
    return undefined;
  }

  return {
    key,
    namespace,
    functionName: call.expression.text,
    range: new vscode.Range(
      document.positionAt(firstArg.getStart()),
      document.positionAt(firstArg.getEnd()),
    ),
  };
}

function extractNamespaceFromCall(call: ts.CallExpression): string | undefined {
  const [firstArg] = call.arguments;
  if (!firstArg) {
    return undefined;
  }

  if (ts.isArrayLiteralExpression(firstArg)) {
    const firstElement = firstArg.elements[0];
    return firstElement ? getLiteralString(firstElement) : undefined;
  }

  if (ts.isObjectLiteralExpression(firstArg)) {
    for (const property of firstArg.properties) {
      if (!ts.isPropertyAssignment(property)) {
        continue;
      }

      const propertyName = getPropertyName(property.name);
      if (propertyName === "ns") {
        return getLiteralString(property.initializer);
      }
    }
  }

  return getLiteralString(firstArg);
}

function isHookCall(call: ts.CallExpression, hookNames: string[]): boolean {
  return (
    ts.isIdentifier(call.expression) && hookNames.includes(call.expression.text)
  );
}

function getPropertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }

  return undefined;
}

function getLiteralString(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }

  return undefined;
}

async function readTranslationFile(
  uri: vscode.Uri,
): Promise<TranslationTable | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    const source = Buffer.from(bytes).toString("utf8");
    return parseTranslationTable(source, uri.fsPath);
  } catch (error) {
    if (error instanceof vscode.FileSystemError) {
      return undefined;
    }

    void vscode.window.showWarningMessage(
      `Could not read ${uri.fsPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

async function upsertTranslationValue(
  uri: vscode.Uri,
  key: string,
  value: string,
): Promise<void> {
  const current = (await readTranslationFile(uri)) ?? {};
  current[key] = value;
  const formatted = formatTranslationModule(sortEntries(current));
  await vscode.workspace.fs.createDirectory(
    vscode.Uri.file(path.dirname(uri.fsPath)),
  );
  await vscode.workspace.fs.writeFile(uri, Buffer.from(formatted, "utf8"));
}

function parseTranslationTable(
  source: string,
  fileName: string,
): TranslationTable | undefined {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(fileName),
  );
  const objectLiteral = findExportedTranslationsObject(sourceFile);
  if (!objectLiteral) {
    return undefined;
  }

  const translations: TranslationTable = {};
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property)) {
      continue;
    }

    const propertyName = getObjectPropertyKey(property.name);
    const propertyValue = getLiteralString(property.initializer);
    if (propertyName === undefined || propertyValue === undefined) {
      continue;
    }

    translations[propertyName] = propertyValue;
  }

  return translations;
}

function findExportedTranslationsObject(
  sourceFile: ts.SourceFile,
): ts.ObjectLiteralExpression | undefined {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const direct = resolveObjectExpression(statement.expression, sourceFile);
      if (direct) {
        return direct;
      }
    }
  }

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }

    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) {
        continue;
      }

      if (declaration.name.text !== "translations") {
        continue;
      }

      const resolved = resolveObjectExpression(
        declaration.initializer,
        sourceFile,
      );
      if (resolved) {
        return resolved;
      }
    }
  }

  return undefined;
}

function resolveObjectExpression(
  expression: ts.Expression,
  sourceFile: ts.SourceFile,
): ts.ObjectLiteralExpression | undefined {
  if (ts.isObjectLiteralExpression(expression)) {
    return expression;
  }

  if (!ts.isIdentifier(expression)) {
    return undefined;
  }

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }

    for (const declaration of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(declaration.name) ||
        declaration.name.text !== expression.text ||
        !declaration.initializer
      ) {
        continue;
      }

      if (ts.isObjectLiteralExpression(declaration.initializer)) {
        return declaration.initializer;
      }
    }
  }

  return undefined;
}

function getObjectPropertyKey(name: ts.PropertyName): string | undefined {
  if (
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isIdentifier(name)
  ) {
    return name.text;
  }

  return undefined;
}

function formatTranslationModule(entries: TranslationTable): string {
  const lines = Object.entries(entries).map(
    ([sourceText, translatedText]) =>
      `  ${JSON.stringify(sourceText)}: ${JSON.stringify(translatedText)},`,
  );
  return [
    "const translations = {",
    ...lines,
    "};",
    "",
    "export default translations;",
    "",
  ].join("\n");
}

function sortEntries(entries: TranslationTable): TranslationTable {
  return Object.entries(entries)
    .sort(([left], [right]) => left.localeCompare(right))
    .reduce<TranslationTable>((accumulator, [key, value]) => {
      accumulator[key] = value;
      return accumulator;
    }, {});
}

async function getSuggestedTranslation(sourceText: string): Promise<string> {
  const clipboardText = await vscode.env.clipboard.readText();
  if (
    clipboardText.trim().length > 0 &&
    clipboardText.trim() !== sourceText.trim()
  ) {
    return clipboardText.trim();
  }

  return sourceText;
}

function dedupeMissingTranslations(
  items: MissingTranslation[],
): MissingTranslation[] {
  const unique = new Map<string, MissingTranslation>();
  for (const item of items) {
    unique.set(`${item.namespace}:${item.key}`, item);
  }

  return [...unique.values()];
}

function sanitizeTranslationFiles(
  value: Record<string, string>,
): Record<string, string> {
  return Object.entries(value ?? {})
    .filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && entry[1].trim().length > 0,
    )
    .reduce<Record<string, string>>((accumulator, [namespace, filePath]) => {
      accumulator[namespace] = filePath;
      return accumulator;
    }, {});
}

function uniqueStrings(values: string[]): string[] {
  return [
    ...new Set(
      values.filter(
        (value): value is string =>
          typeof value === "string" && value.trim().length > 0,
      ),
    ),
  ];
}

function getScriptKind(fileName: string): ts.ScriptKind {
  if (fileName.endsWith(".tsx")) {
    return ts.ScriptKind.TSX;
  }

  if (fileName.endsWith(".jsx")) {
    return ts.ScriptKind.JSX;
  }

  if (fileName.endsWith(".js")) {
    return ts.ScriptKind.JS;
  }

  return ts.ScriptKind.TS;
}

function isConfiguredTranslationFile(uri: vscode.Uri): boolean {
  const config = getConfig();
  const normalized = path.normalize(uri.fsPath);
  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];

  return Object.values(config.translationFiles)
    .flatMap((filePath) =>
      workspaceFolders.map((folder) =>
        path.normalize(path.resolve(folder.uri.fsPath, filePath)),
      ),
    )
    .includes(normalized);
}
