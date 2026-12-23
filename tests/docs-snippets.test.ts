import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { responseBody, type MockResponse } from './helpers/mock-response.js';

// The docs pages embed the files of examples/ instead of holding SDK code inline,
// so that code is type-checked and run here against the contract mocks.

// The examples import the package by name; point both entries at the source.
vi.mock('@poli-page/sdk', () => import('../src/index.js'));
vi.mock('@poli-page/sdk/node', () => import('../src/node.js'));

const REPO_ROOT = resolve(__dirname, '..');
const EXAMPLES = join(REPO_ROOT, 'examples');
const PAGES_ROOT = join(REPO_ROOT, 'docs', 'src', 'content', 'docs');

/** The pages whose SDK code all comes from example files. */
const PAGES = [
	'getting-started/quick-start.mdx',
	'production/cancellation.mdx',
	'production/errors.mdx',
	'production/observability.mdx',
	'production/retries-and-idempotency.mdx',
];

/** What a line of a fence may be, by fence language. Any other language is refused. */
const ALLOWED_FENCE_LINES: Record<string, RegExp[]> = {
	bash: [/^export POLI_PAGE_API_KEY=pp_sandbox_\w+( +#.*)?$/],
	json: [],
	yaml: [],
};

const examples = readdirSync(EXAMPLES, { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.ts'))
	.map((file) => file.replaceAll('\\', '/'))
	.sort();

// A Windows checkout ends lines with CRLF; the patterns below expect LF.
const readPage = (page: string) => readFileSync(join(PAGES_ROOT, page), 'utf8').replaceAll('\r\n', '\n');

/** The `examples/` files a page imports as text, with the name each is bound to. */
function embeds(source: string): { name: string; file: string }[] {
	return [...source.matchAll(/^import (\w+) from '@examples\/([^'?]+)\?raw';$/gm)].map((m) => ({
		name: m[1],
		file: m[2],
	}));
}

describe('docs pages', () => {
	it.each(PAGES)('%s holds only allow-listed fences', (page) => {
		const fences = [...readPage(page).matchAll(/^ *```(\w*)[^\n]*\n([\s\S]*?)^ *```/gm)];
		const refused = fences.flatMap(([, lang = '', body = '']) =>
			body
				.split('\n')
				.filter((line) => line !== '')
				.filter((line) => !ALLOWED_FENCE_LINES[lang]?.some((allowed) => allowed.test(line)))
				.map((line) => `${lang}: ${line}`),
		);
		expect(refused).toEqual([]);
	});

	it.each(PAGES)('%s renders every example it imports', (page) => {
		const source = readPage(page);
		const imported = embeds(source);
		expect(imported.length).toBeGreaterThan(0);
		for (const { name, file } of imported) {
			expect(examples).toContain(file);
			expect(source).toContain(`<Code code={${name}} lang="ts" />`);
		}
	});

	it('embed every file of examples/docs', () => {
		const embedded = PAGES.flatMap((page) => embeds(readPage(page)).map((e) => e.file));
		expect(examples.filter((f) => f.startsWith('docs/') && !embedded.includes(f))).toEqual([]);
	});
});

describe('examples', () => {
	it('type-check against the SDK source', () => {
		const configPath = join(EXAMPLES, 'tsconfig.json');
		const { config, error } = ts.readConfigFile(configPath, (path) => ts.sys.readFile(path));
		const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config, ts.sys, EXAMPLES);
		// The program knows nothing of the config file's own errors, so they are added here.
		const diagnostics = [
			...(error ? [error] : []),
			...errors,
			...ts.getPreEmitDiagnostics(ts.createProgram(fileNames, options)),
		];
		expect(
			ts.formatDiagnostics(diagnostics, {
				getCanonicalFileName: (name) => name,
				getCurrentDirectory: () => REPO_ROOT,
				getNewLine: () => '\n',
			}),
		).toBe('');
	}, 60_000);

	describe('run against the contract mocks', () => {
		interface ContractCase {
			id: string;
			responses: MockResponse[];
			expect: { requests: { method: string; path: string }[] };
		}

		// One success case per API route; together they answer everything an example sends.
		const CASES = [
			'render.pdf.ok',
			'render.preview.ok',
			'documents.get.ok',
			'documents.preview.ok',
			'documents.thumbnails.ok',
			'documents.delete.ok',
			'documents.proof.ok',
			'documents.verify.ok',
		];
		const MOCK_ORIGIN = 'https://storage.mock.invalid';

		/** `GET /v1/documents/doc_abc123?x` as `GET /v1/documents/:id`. */
		const route = (method: string, url: string) => {
			const { pathname } = new URL(url, MOCK_ORIGIN);
			return `${method} ${pathname
				.replace(/^\/v1\/documents\/[^/]+/, '/v1/documents/:id')
				.replace(/^\/storage\/.*/, '/storage')}`;
		};

		const routes = new Map<string, MockResponse>();
		let unanswered: string[] = [];
		let workDir: string;
		const startDir = process.cwd();

		beforeAll(() => {
			const path = process.env.POLI_CONTRACT;
			if (!path) throw new Error('POLI_CONTRACT must name the pinned contract.json');
			const contract = JSON.parse(readFileSync(path, 'utf8')) as { cases: ContractCase[] };
			for (const id of CASES) {
				const found = contract.cases.find((c) => c.id === id);
				if (!found) throw new Error(`the contract has no case ${id}`);
				found.expect.requests.forEach((request, i) => {
					routes.set(route(request.method, request.path), found.responses[i]);
				});
			}

			// The examples that read or write files do it relative to the working directory.
			workDir = mkdtempSync(join(tmpdir(), 'examples-'));
			mkdirSync(join(workDir, 'invoices'));
			writeFileSync(join(workDir, 'invoices', 'INV-001.pdf'), '%PDF-1.4\n');
			process.chdir(workDir);
		});

		afterAll(() => {
			process.chdir(startDir);
			rmSync(workDir, { recursive: true, force: true });
		});

		beforeEach(() => {
			unanswered = [];
			vi.stubEnv('POLI_PAGE_API_KEY', 'pp_sandbox_00000000000000000000000000000000');
			vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
				const key = route(init?.method ?? 'GET', String(input));
				const step = routes.get(key);
				if (!step) {
					unanswered.push(key);
					return Promise.resolve(new Response(null, { status: 400 }));
				}
				const body = responseBody(step, MOCK_ORIGIN) ?? null;
				return Promise.resolve(new Response(body, { status: step.status, headers: step.headers }));
			});
			vi.spyOn(console, 'log').mockImplementation(() => {});
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			vi.spyOn(console, 'error').mockImplementation(() => {});
		});

		afterEach(() => {
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
			vi.unstubAllGlobals();
		});

		it.each(examples)('%s', async (file) => {
			await import(/* @vite-ignore */ join(EXAMPLES, file));
			expect(unanswered).toEqual([]);
			// An example that catches its own failure reports it here.
			expect(console.warn).not.toHaveBeenCalled();
			expect(console.error).not.toHaveBeenCalled();
		});
	});
});
