import * as assert from 'assert';
import * as vscode from 'vscode';
import { extractTranslationCalls } from '../i18n';
import { getMissingTranslationAtPosition } from '../extension';

suite('Extension Test Suite', () => {
	test('finds translation calls for namespaced hooks', async () => {
		const document = await vscode.workspace.openTextDocument({
			language: 'typescript',
			content: [
				"const { t } = useTranslation('checkout');",
				"const title = t('hero.title');",
			].join('\n'),
		});

		const occurrences = extractTranslationCalls(document, {
			enabled: true,
			promptOnSave: true,
			defaultNamespace: 'common',
			hookNames: ['useTranslation', 'useTranslate'],
			translationFiles: {},
			sourceLabel: 'English',
			targetLabel: 'French',
		});

		assert.strictEqual(occurrences.length, 1);
		assert.strictEqual(occurrences[0]?.namespace, 'checkout');
		assert.strictEqual(occurrences[0]?.key, 'hero.title');
	});

	test('supports aliased translation functions', async () => {
		const document = await vscode.workspace.openTextDocument({
			language: 'typescriptreact',
			content: [
				"const { t: translate } = useTranslation({ ns: 'marketing' });",
				"export const title = translate('banner.copy');",
			].join('\n'),
		});

		const occurrences = extractTranslationCalls(document, {
			enabled: true,
			promptOnSave: true,
			defaultNamespace: 'common',
			hookNames: ['useTranslation', 'useTranslate'],
			translationFiles: {},
			sourceLabel: 'English',
			targetLabel: 'French',
		});

		assert.strictEqual(occurrences.length, 1);
		assert.strictEqual(occurrences[0]?.namespace, 'marketing');
		assert.strictEqual(occurrences[0]?.functionName, 'translate');
	});

	test('finds actionable missing translation at cursor position', () => {
		const diagnostics: vscode.Diagnostic[] = [];
		const range = new vscode.Range(new vscode.Position(2, 10), new vscode.Position(2, 24));
		const diagnostic = new vscode.Diagnostic(
			range,
			'Missing translation in namespace "checkout" for source text "hero.title".',
			vscode.DiagnosticSeverity.Warning,
		);
		diagnostic.source = 'i18n-helper';
		diagnostic.code = JSON.stringify({
			key: 'hero.title',
			namespace: 'checkout',
			translationFile: 'C:/workspace/src/i18n/checkout.ts',
		});
		diagnostics.push(diagnostic);

		const match = getMissingTranslationAtPosition(diagnostics, new vscode.Position(2, 12));

		assert.ok(match);
		assert.strictEqual(match?.namespace, 'checkout');
		assert.strictEqual(match?.key, 'hero.title');
	});
});
