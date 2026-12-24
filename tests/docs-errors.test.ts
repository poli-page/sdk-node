import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The docs extractor (scripts/extract-api) takes the methods, their params and the error codes
// from the pinned contract (`POLI_CONTRACT`), and renders each error row of a method page with
// the description the errors page holds for that code, the code linking to its row there. The
// Docs build runs only after merge, so this test applies the same rules in the PR's own CI.

const REPO_ROOT = resolve(__dirname, '..');

// scripts/ is outside the root tsconfig (strictness differs), and a static import
// would pull it into the program TypeDoc type-checks: load the modules by path.
const EXTRACTOR = join(REPO_ROOT, 'scripts', 'extract-api');
const load = <T>(file: string): Promise<T> => import(/* @vite-ignore */ join(EXTRACTOR, file)) as Promise<T>;

type ErrorRow = { code: string; when: string };
type Page = { slug: string; mdx: string };
type Contract = {
	sdkMethods: { method: string; params: { name: string }[] }[];
	localHelpers: string[];
	policy: { apiCodes: Record<string, number> };
};
type Census = { contract: Contract; surface: unknown };
const { loadCensus } = await load<{ loadCensus: (repoRoot: string) => Promise<Census> }>('contract.ts');
const { errorAnchor, renderErrorTable } = await load<{
	errorAnchor: (code: string) => string;
	renderErrorTable: (rows: ErrorRow[], linkTo?: string) => string;
}>('error-table.ts');
const { ALL_ROWS, buildErrorsPage, errorDescription } = await load<{
	ALL_ROWS: ErrorRow[];
	buildErrorsPage: (census: Census) => string;
	errorDescription: (code: string) => string;
}>('errors-page.ts');
const { buildMethodPages } = await load<{
	buildMethodPages: (td: unknown, repoRoot: string, census: Census) => Page[];
}>('method-pages.ts');
const { buildClientPage } = await load<{
	buildClientPage: (td: unknown, census: Census) => string;
}>('typedoc-to-mdx.ts');

const census = await loadCensus(REPO_ROOT);

/** The census with its contract changed by `change`. */
function changed(change: (contract: Contract) => void): Census {
	const copy = structuredClone(census);
	change(copy.contract);
	return copy;
}

describe('reference docs', () => {
	describe('errorDescription', () => {
		it('returns the description the errors page prints for the code', () => {
			const when = errorDescription('DOCUMENT_NOT_FOUND');
			expect(when).toBe('404: no stored document matches the supplied id. Not retryable.');
			expect(buildErrorsPage(census)).toContain('no stored document matches the supplied id.');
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

	describe('buildErrorsPage', () => {
		it.each<[string, (contract: Contract) => void, RegExp]>([
			['a code of the contract it does not describe', (c) => (c.policy.apiCodes.NEW_CODE = 400), /"NEW_CODE"/],
			[
				'a description of a code the contract does not have',
				(c) => delete c.policy.apiCodes.DOCUMENT_NOT_FOUND,
				/no error code DOCUMENT_NOT_FOUND/,
			],
		])('fails on %s', (_name, change, message) => {
			expect(() => buildErrorsPage(changed(change))).toThrow(message);
		});
	});

	describe('loadCensus without POLI_CONTRACT', () => {
		afterAll(() => {
			vi.unstubAllEnvs();
			vi.unstubAllGlobals();
		});

		it('downloads the contract of the pinned commit, and fails on an error status', async () => {
			const [commit] = readFileSync(join(REPO_ROOT, 'api-contract.pin'), 'utf8').split(' ');
			const fetch = vi
				.fn()
				.mockResolvedValueOnce(Response.json(census.contract))
				.mockResolvedValueOnce(new Response('', { status: 404 }));
			vi.stubGlobal('fetch', fetch);
			vi.stubEnv('POLI_CONTRACT', '');

			expect(await loadCensus(REPO_ROOT)).toEqual(census);
			expect(fetch).toHaveBeenCalledWith(
				`https://raw.githubusercontent.com/poli-page/api-contract/${commit}/contract.json`,
			);
			await expect(loadCensus(REPO_ROOT)).rejects.toThrow('HTTP 404');
		});
	});

	describe('pages built from TypeDoc', () => {
		let outDir: string;
		let td: unknown;
		let pages: Page[];

		beforeAll(() => {
			outDir = mkdtempSync(join(tmpdir(), 'typedoc-'));
			const json = join(outDir, 'typedoc.json');
			const typedocBin = join(REPO_ROOT, 'node_modules', 'typedoc', 'bin', 'typedoc');
			execFileSync(process.execPath, [typedocBin, '--json', json], { cwd: REPO_ROOT, stdio: 'pipe' });
			td = JSON.parse(readFileSync(json, 'utf8')) as unknown;
			pages = buildMethodPages(td, REPO_ROOT, census);
		}, 120_000);

		afterAll(() => {
			rmSync(outDir, { recursive: true, force: true });
		});

		it('quotes every frontmatter description, so a colon in a doc comment does not break the site', () => {
			// A JSON string is a YAML string.
			for (const p of pages) {
				const value = /^description: (.*)$/m.exec(p.mdx)?.[1] ?? '';
				expect(() => JSON.parse(value) as unknown, `${p.slug}: ${value}`).not.toThrow();
			}
		});

		it('prints no literal Markdown link in any error row', () => {
			for (const p of pages) expect(p.mdx, p.slug).not.toContain('errors reference]');
		});

		it('shows the errors page description of DOCUMENT_NOT_FOUND on documents.get', () => {
			const page = pages.find((p) => p.slug === 'documents-get');
			expect(page?.mdx).toContain('404: no stored document matches the supplied id.');
			expect(page?.mdx).toContain(`href="../../errors/#${errorAnchor('DOCUMENT_NOT_FOUND')}"`);
		});

		const mdxOf = (slug: string) => pages.find((p) => p.slug === slug)?.mdx ?? '';
		const INPUT = ['project', 'template', 'data', 'metadata', 'format', 'orientation', 'locale'];

		it.each([
			['render-pdf', [...INPUT, 'signal', 'idempotencyKey'].map((field) => `input.${field}`)],
			['documents-get', ['id', 'options.signal']],
			// The contract calls the second argument `thumbnails`; the SDK, `options`.
			['documents-thumbnails', ['id', 'options', 'requestOptions.signal']],
			['auth-whoami', ['options.signal']],
			// A helper the contract does not list the params of shows its signature.
			['documents-verify-bytes', ['bytes', 'options']],
		])('lists the params of %s', (slug, names) => {
			const json = /<ParamsTable params=\{(.*)\} \/>/.exec(mdxOf(slug))?.[1] ?? '[]';
			expect((JSON.parse(json) as { name: string }[]).map((row) => row.name)).toEqual(names);
		});

		it.each([
			['render-pdf', ['QUOTA_EXCEEDED', 'DOWNLOAD_FAILED'], ['DOCUMENT_NOT_FOUND', 'io_error']],
			['documents-get', ['DOCUMENT_NOT_FOUND', 'invalid_response'], ['QUOTA_EXCEEDED', 'DOWNLOAD_FAILED']],
			['documents-delete', ['network_error'], ['invalid_response']],
			['render-to-file', ['DOWNLOAD_FAILED', 'io_error'], ['DOCUMENT_NOT_FOUND']],
			['documents-verify', ['VALIDATION_ERROR'], ['io_error']],
			// These two hash the file themselves, so the hash they send is well formed.
			['documents-verify-bytes', ['network_error'], ['VALIDATION_ERROR', 'io_error']],
			['verify-file', ['io_error'], ['VALIDATION_ERROR', 'DOWNLOAD_FAILED']],
		])('lists on %s the errors it can raise', (slug, raised, never) => {
			const mdx = mdxOf(slug);
			const listed = (code: string) => mdx.includes(`<code>${code}</code></a>`);
			expect(raised.filter((code) => !listed(code))).toEqual([]);
			expect(never.filter(listed)).toEqual([]);
		});

		it.each<[string, (contract: Contract) => void, string]>([
			[
				'a contract param the SDK does not declare',
				(c) => c.sdkMethods.find((m) => m.method === 'render.pdf')!.params.push({ name: 'nope' }),
				'render.pdf does not declare nope',
			],
			[
				'a contract method the SDK does not have',
				(c) => c.sdkMethods.push({ ...c.sdkMethods[0], method: 'render.nope' }),
				'could not find render.nope',
			],
			[
				'a helper of no contract method',
				(c) => c.localHelpers.push('nope.helper'),
				'no contract method behind the helper nope.helper',
			],
		])('fail on %s', (_name, change, message) => {
			expect(() => buildMethodPages(td, REPO_ROOT, changed(change))).toThrow(message);
		});

		it('link each namespace method from the client page', () => {
			expect(buildClientPage(td, census)).toContain('- `auth`: [`auth.whoami`](../methods/auth-whoami/)');
		});
	});
});
