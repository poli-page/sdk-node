import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The docs extractor (scripts/extract-api) renders each error row of a method
// page with the description the errors page holds for that code, the code
// linking to its row there. The Docs build runs only after merge, so this
// test applies the same rules in the PR's own CI.

const REPO_ROOT = resolve(__dirname, '..');

// scripts/ is outside the root tsconfig (strictness differs), and a static import
// would pull it into the program TypeDoc type-checks: load the modules by path.
const EXTRACTOR = join(REPO_ROOT, 'scripts', 'extract-api');
const load = <T>(file: string): Promise<T> => import(/* @vite-ignore */ join(EXTRACTOR, file)) as Promise<T>;

type ErrorRow = { code: string; when: string };
const { errorAnchor, renderErrorTable } = await load<{
	errorAnchor: (code: string) => string;
	renderErrorTable: (rows: ErrorRow[], linkTo?: string) => string;
}>('error-table.ts');
const { ALL_ROWS, buildErrorsPage, errorDescription } = await load<{
	ALL_ROWS: ErrorRow[];
	buildErrorsPage: () => string;
	errorDescription: (code: string) => string;
}>('errors-page.ts');
const { buildMethodPages } = await load<{
	buildMethodPages: (td: unknown, repoRoot: string) => Array<{ slug: string; mdx: string }>;
}>('method-pages.ts');

describe('reference docs: error rows', () => {
	describe('errorDescription', () => {
		it('returns the description the errors page prints for the code', () => {
			const when = errorDescription('DOCUMENT_NOT_FOUND');
			expect(when).toBe('404: no stored document matches the supplied id. Not retryable.');
			expect(buildErrorsPage()).toContain('no stored document matches the supplied id.');
		});

		it('leaves every description with paired backticks, so none is read as a code span by accident', () => {
			const unpaired = ALL_ROWS.filter((r) => (r.when.match(/`/g) ?? []).length % 2 !== 0).map((r) => r.code);
			expect(unpaired).toEqual([]);
		});

		it('fails naming a code the errors page does not list', () => {
			expect(() => errorDescription('NOT_A_REAL_CODE')).toThrow(/"NOT_A_REAL_CODE"/);
		});
	});

	describe('renderErrorTable', () => {
		it('puts an anchor on each row of the errors page', () => {
			const html = renderErrorTable([{ code: 'DOCUMENT_NOT_FOUND', when: 'x' }]);
			expect(html).toContain(`<tr id="${errorAnchor('DOCUMENT_NOT_FOUND')}">`);
		});

		it('links each code to its row on the errors page', () => {
			const html = renderErrorTable([{ code: 'DOCUMENT_NOT_FOUND', when: 'x' }], '../../errors/');
			expect(html).toContain(
				`<a href="../../errors/#${errorAnchor('DOCUMENT_NOT_FOUND')}"><code>DOCUMENT_NOT_FOUND</code></a>`,
			);
		});

		it('escapes the text so MDX reads it as text, and renders backticks as code', () => {
			const html = renderErrorTable([{ code: 'c', when: 'a `<reason>` {x} & y' }]);
			expect(html).toContain('a <code>&lt;reason&gt;</code> &#123;x&#125; &amp; y');
		});
	});

	describe('method pages', () => {
		let outDir: string;
		let pages: Array<{ slug: string; mdx: string }>;

		beforeAll(() => {
			outDir = mkdtempSync(join(tmpdir(), 'typedoc-'));
			const json = join(outDir, 'typedoc.json');
			const typedocBin = join(REPO_ROOT, 'node_modules', 'typedoc', 'bin', 'typedoc');
			execFileSync(process.execPath, [typedocBin, '--json', json], { cwd: REPO_ROOT, stdio: 'pipe' });
			pages = buildMethodPages(JSON.parse(readFileSync(json, 'utf8')) as unknown, REPO_ROOT);
		}, 120_000);

		afterAll(() => {
			rmSync(outDir, { recursive: true, force: true });
		});

		it('prints no literal Markdown link in any error row', () => {
			for (const p of pages) expect(p.mdx, p.slug).not.toContain('errors reference]');
		});

		it('shows the errors page description of DOCUMENT_NOT_FOUND on documents.get', () => {
			const page = pages.find((p) => p.slug === 'documents-get');
			expect(page?.mdx).toContain('404: no stored document matches the supplied id.');
			expect(page?.mdx).toContain(`href="../../errors/#${errorAnchor('DOCUMENT_NOT_FOUND')}"`);
		});
	});
});
