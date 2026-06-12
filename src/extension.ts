import * as vscode from 'vscode';
import {
	DIAGNOSTIC_SOURCE,
	ensureTranslation,
	findMissingTranslations,
	getConfig,
	MissingTranslation,
	scanWorkspace,
} from './i18n';

const ADD_TRANSLATION_COMMAND = 'i18n-helper.addTranslation';
const ADD_ALL_TRANSLATIONS_COMMAND = 'i18n-helper.addMissingTranslations';
const SCAN_WORKSPACE_COMMAND = 'i18n-helper.scanWorkspace';

class MissingTranslationCodeActionProvider implements vscode.CodeActionProvider {
	public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

	provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
		const actions: vscode.CodeAction[] = [];
		const missingItems = context.diagnostics
			.filter(diagnostic => diagnostic.source === DIAGNOSTIC_SOURCE)
			.map(diagnostic => diagnosticToMissingTranslation(diagnostic))
			.filter((value): value is MissingTranslation => value !== undefined);

		for (const missing of missingItems) {
			if (!missing.translationFile) {
				continue;
			}

			if (!missing.range.intersection(range)) {
				continue;
			}

			const action = new vscode.CodeAction(`Add ${missing.namespace}.${missing.key}`, vscode.CodeActionKind.QuickFix);
			action.command = {
				command: ADD_TRANSLATION_COMMAND,
				title: 'Add translation',
				arguments: [document.uri, missing],
			};
			actions.push(action);
		}

		if (missingItems.length > 1) {
			const action = new vscode.CodeAction('Add all missing translations in file', vscode.CodeActionKind.QuickFix);
			action.command = {
				command: ADD_ALL_TRANSLATIONS_COMMAND,
				title: 'Add all missing translations in file',
				arguments: [document.uri, missingItems],
			};
			actions.push(action);
		}

		return actions;
	}
}

export function activate(context: vscode.ExtensionContext) {
	const diagnostics = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
	context.subscriptions.push(diagnostics);

	const refreshDocument = async (document: vscode.TextDocument) => {
		if (!isSupportedDocument(document)) {
			return;
		}

		const config = getConfig();
		if (!config.enabled) {
			diagnostics.delete(document.uri);
			return;
		}

		const missing = await findMissingTranslations(document);
		diagnostics.set(document.uri, missing.map(createDiagnostic));
	};

	const promptForMissingTranslations = async (document: vscode.TextDocument) => {
		const config = getConfig();
		if (!config.enabled || !config.promptOnSave) {
			return;
		}

		const currentDiagnostics = diagnostics.get(document.uri) ?? [];
		if (currentDiagnostics.length === 0) {
			return;
		}

		const actionableMissing = currentDiagnostics
			.map(diagnostic => diagnosticToMissingTranslation(diagnostic))
			.filter((value): value is MissingTranslation => value !== undefined && value.translationFile !== undefined);
		if (actionableMissing.length === 0) {
			return;
		}

		const fileName = document.fileName.split(/[/\\]/).at(-1) ?? document.fileName;
		const selection = await vscode.window.showInformationMessage(
			`${actionableMissing.length} missing translation${actionableMissing.length === 1 ? '' : 's'} in ${fileName}.`,
			'Add now',
			'Later',
		);

		if (selection !== 'Add now') {
			return;
		}

		await addMissingTranslations(document.uri, actionableMissing, refreshDocument);
	};

	context.subscriptions.push(
		vscode.commands.registerCommand(ADD_TRANSLATION_COMMAND, async (uri?: vscode.Uri, missing?: MissingTranslation) => {
			if (!uri || !missing || !missing.translationFile) {
				return;
			}

			const document = await vscode.workspace.openTextDocument(uri);
			const applied = await ensureTranslation(document, missing);
			if (applied) {
				await refreshDocument(document);
			}
		}),
		vscode.commands.registerCommand(ADD_ALL_TRANSLATIONS_COMMAND, async (uri?: vscode.Uri, missing?: MissingTranslation[]) => {
			if (!uri || !missing) {
				return;
			}

			await addMissingTranslations(uri, missing, refreshDocument);
		}),
		vscode.commands.registerCommand(SCAN_WORKSPACE_COMMAND, async () => {
			const missingByFile = await scanWorkspace();
			const total = [...missingByFile.values()].reduce((count, items) => count + items.length, 0);

			if (total === 0) {
				void vscode.window.showInformationMessage('No missing translations found in the workspace.');
				return;
			}

			void vscode.window.showWarningMessage(`Found ${total} missing translation${total === 1 ? '' : 's'} across ${missingByFile.size} file${missingByFile.size === 1 ? '' : 's'}. Open a file and use Quick Fix to add them.`);
		}),
		vscode.workspace.onDidOpenTextDocument(document => {
			void refreshDocument(document);
		}),
		vscode.workspace.onDidSaveTextDocument(document => {
			void (async () => {
				await refreshDocument(document);
				await promptForMissingTranslations(document);
			})();
		}),
		vscode.workspace.onDidChangeTextDocument(event => {
			void refreshDocument(event.document);
		}),
		vscode.workspace.onDidChangeConfiguration(event => {
			if (!event.affectsConfiguration('i18n-helper')) {
				return;
			}

			for (const document of vscode.workspace.textDocuments) {
				void refreshDocument(document);
			}
		}),
		vscode.workspace.onDidCloseTextDocument(document => diagnostics.delete(document.uri)),
		vscode.languages.registerCodeActionsProvider(
			[{ language: 'typescript' }, { language: 'typescriptreact' }, { language: 'javascript' }, { language: 'javascriptreact' }],
			new MissingTranslationCodeActionProvider(),
			{ providedCodeActionKinds: MissingTranslationCodeActionProvider.providedCodeActionKinds },
		),
	);

	for (const document of vscode.workspace.textDocuments) {
		void refreshDocument(document);
	}
	if (vscode.window.activeTextEditor) {
		void refreshDocument(vscode.window.activeTextEditor.document);
	}
}

export function deactivate() {}

async function addMissingTranslations(
	uri: vscode.Uri,
	missing: MissingTranslation[],
	refreshDocument: (document: vscode.TextDocument) => Promise<void>,
): Promise<void> {
	const document = await vscode.workspace.openTextDocument(uri);
	const uniqueItems = uniqueMissing(missing);

	for (const item of uniqueItems) {
		const applied = await ensureTranslation(document, item);
		if (!applied) {
			break;
		}
	}

	await refreshDocument(document);
	if ((await findMissingTranslations(document)).length === 0) {
		const fileName = document.fileName.split(/[/\\]/).at(-1) ?? document.fileName;
		void vscode.window.showInformationMessage(`Translations are up to date for ${fileName}.`);
	}
}

function createDiagnostic(missing: MissingTranslation): vscode.Diagnostic {
	const diagnostic = new vscode.Diagnostic(
		missing.range,
		missing.translationFile
			? `Missing translation in namespace "${missing.namespace}" for source text "${missing.key}".`
			: `Namespace "${missing.namespace}" is not configured. Add it to i18n-helper.translationFiles.`,
		vscode.DiagnosticSeverity.Warning,
	);
	diagnostic.source = DIAGNOSTIC_SOURCE;
	diagnostic.code = JSON.stringify({ key: missing.key, namespace: missing.namespace, translationFile: missing.translationFile?.fsPath });
	return diagnostic;
}

function diagnosticToMissingTranslation(diagnostic: vscode.Diagnostic): MissingTranslation | undefined {
	if (typeof diagnostic.code !== 'string') {
		return undefined;
	}

	try {
		const parsed = JSON.parse(diagnostic.code) as { key: string; namespace: string; translationFile?: string };
		return {
			key: parsed.key,
			namespace: parsed.namespace,
			functionName: 't',
			range: diagnostic.range,
			translationFile: parsed.translationFile ? vscode.Uri.file(parsed.translationFile) : undefined,
		};
	} catch {
		return undefined;
	}
}

function uniqueMissing(missing: MissingTranslation[]): MissingTranslation[] {
	const result: MissingTranslation[] = [];
	const seen = new Set<string>();

	for (const item of missing) {
		const key = `${item.namespace}:${item.key}`;
		if (seen.has(key)) {
			continue;
		}

		seen.add(key);
		result.push(item);
	}

	return result;
}

function isSupportedDocument(document: vscode.TextDocument): boolean {
	return ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'].includes(document.languageId);
}
