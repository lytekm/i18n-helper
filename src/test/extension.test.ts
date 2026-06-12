import * as assert from 'assert';
import * as vscode from 'vscode';
import { extractTranslationCalls } from '../i18n';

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
});
