import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The snippets of the pages below are files under examples/: this test type-checks every example
// against the SDK sources and runs it against the contract mocks, so a renamed parameter fails
// here instead of leaving a page wrong. A docs site page imports its file; README.md, which
// GitHub and npm render as is, holds a copy under `<!-- example: <file> -->`, compared here.

const REPO_ROOT = resolve(__dirname, '..');

const PAGES = [
	'README.md',
	'docs/src/content/docs/concepts/authentication.mdx',
	'docs/src/content/docs/concepts/configuration.mdx',
	'docs/src/content/docs/concepts/output-handling.mdx',
	'docs/src/content/docs/concepts/render-modes.mdx',
	'docs/src/content/docs/getting-started/install.mdx',
	'docs/src/content/docs/getting-started/quick-start.mdx',
	'docs/src/content/docs/production/cancellation.mdx',
	'docs/src/content/docs/production/errors.mdx',
	'docs/src/content/docs/production/observability.mdx',
	'docs/src/content/docs/production/retries-and-idempotency.mdx',
];

/** A file of the repository, with LF line ends (a Windows checkout has CRLF). */
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8').replaceAll('\r\n', '\n');

const EXAMPLES = readdirSync(join(REPO_ROOT, 'examples'), { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.ts'))
	.map((file) => `examples/${file.replaceAll('\\', '/')}`);

// ---------------------------------------------------------------------------
// The pages
// ---------------------------------------------------------------------------

const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

/** What a line of a fence that is not an example may be. Any other language must be an example. */
const ALLOWED_LINES: Record<string, RegExp[]> = {
	bash: [
		/^(npm install|pnpm add|yarn add) @poli-page\/sdk$/,
		/^# or$/,
		/^export POLI_PAGE_API_KEY=pp_sandbox_\w+( +#.*)?$/,
		new RegExp(`^(npm test|npm run (${Object.keys(scripts).join('|')}))( +#.*)?$`),
		/^sha=\$\(cut -d' ' -f1 api-contract\.pin\)$/,
		/^curl -fsSL -o \/tmp\/poli-page-contract\.json "https:\/\/raw\.githubusercontent\.com\/poli-page\/api-contract\/\$sha\/contract\.json"$/,
		/^POLI_CONTRACT=\/tmp\/poli-page-contract\.json npm test$/,
	],
	yaml: [],
	json: [],
	// Plain text (a regular expression, an output) holds no code to keep right.
	text: [/.*/],
};

const FENCE = /(?:^<!-- example: (\S+) -->\n)?^[ \t]*```(\S*).*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;

/** The fences of `markdown` that are neither a current copy of an example nor allowed lines. */
function fenceProblems(markdown: string): string[] {
	return [...markdown.matchAll(FENCE)].flatMap(([, file, lang = '', body = '']) => {
		const allowed = ALLOWED_LINES[lang];
		if (allowed) {
			return body
				.split('\n')
				.filter((line) => line.trim() && !allowed.some((pattern) => pattern.test(line)))
				.map((line) => `${lang} line not in the allow-list: ${line}`);
		}
		if (file === undefined) return [`inline ${lang} fence: ${body.split('\n')[0]}`];
		if (!EXAMPLES.includes(file)) return [`no such example: ${file}`];
		return body === read(file) ? [] : [`differs from ${file}`];
	});
}

/** The examples a site page imports, by the name it gives each. */
function imports(markdown: string): Map<string, string> {
	const found = markdown.matchAll(/^import (\w+) from '@examples\/(\S+)\?raw';$/gm);
	return new Map([...found].map(([, name, file]) => [name, `examples/${file}`]));
}

/** The `<Code>` tags of `markdown` that show anything but an imported example. */
function codeTagProblems(markdown: string): string[] {
	const names = imports(markdown);
	return markdown
		.split(/<Code\b/)
		.slice(1)
		.filter((tag) => !names.has(/^ code=\{(\w+)\} lang="ts" \/>/.exec(tag)?.[1] ?? ''))
		.map((tag) => `<Code> tag of no imported example: <Code${tag.split('\n')[0]}`);
}

/** Everything in `markdown` that shows code which is not an example. */
const pageProblems = (markdown: string) => [
	...fenceProblems(markdown),
	...codeTagProblems(markdown),
];

/** The examples a page shows: `?raw` imports of a site page, markers of README.md. */
function embedded(page: string): string[] {
	const markdown = read(page);
	const imported = [...imports(markdown)]
		.filter(([name]) => markdown.includes(`<Code code={${name}} lang="ts" />`))
		.map(([, file]) => file);
	const marked = [...markdown.matchAll(/^<!-- example: (\S+) -->$/gm)].map(([, file]) => file);
	return [...imported, ...marked];
}

describe('doc page snippets', () => {
	it.each(PAGES)('%s shows examples and holds no code of its own', (page) => {
		expect(pageProblems(read(page))).toEqual([]);
		expect(embedded(page)).not.toEqual([]);
		expect(embedded(page).filter((file) => !EXAMPLES.includes(file))).toEqual([]);
	});

	it('shows every file of examples/docs/ on a page', () => {
		const shown = new Set(PAGES.flatMap(embedded));
		expect(EXAMPLES.filter((f) => f.startsWith('examples/docs/') && !shown.has(f))).toEqual([]);
	});

	it.each([
		['an inline SDK fence', '```ts\nclient.render.pdf();\n```', 'inline ts fence'],
		['a stale copy', '<!-- example: examples/render-pdf.ts -->\n```ts\nold();\n```', 'differs from'],
		['a missing example', '<!-- example: examples/none.ts -->\n```ts\n```', 'no such example'],
		['an unknown command', '```bash\nnpm run no-such-script\n```', 'not in the allow-list'],
		['a yaml fence', '```yaml\nkey: value\n```', 'not in the allow-list'],
		['code written in a <Code> tag', '<Code lang="ts" code={`old()`} />', 'no imported example'],
		['a <Code> tag of no import', '<Code code={old} lang="ts" />', 'no imported example'],
	])('reports %s', (_name, markdown, problem) => {
		expect(pageProblems(markdown)).toEqual([expect.stringContaining(problem)]);
	});
});

// ---------------------------------------------------------------------------
// The examples
// ---------------------------------------------------------------------------

describe('examples', () => {
	const PRELOAD = 'tests/helpers/contract-fetch.ts';
	let outDir: string;
	let diagnostics: string;

	beforeAll(() => {
		outDir = mkdtempSync(join(tmpdir(), 'examples-'));
		const { options, fileNames } = ts.parseJsonConfigFileContent(
			{
				extends: './tsconfig.json',
				compilerOptions: {
					module: 'esnext',
					moduleResolution: 'bundler',
					noEmit: false,
					declaration: false,
					sourceMap: false,
					rootDir: '.',
					outDir,
					paths: { '@poli-page/sdk': ['./src/index.ts'], '@poli-page/sdk/node': ['./src/node.ts'] },
				},
				include: [],
				files: ['src/global.d.ts', PRELOAD, ...EXAMPLES],
			},
			ts.sys,
			REPO_ROOT,
		);
		const program = ts.createProgram(fileNames, options);
		const emitted = program.emit();
		diagnostics = ts.formatDiagnostics(
			[...ts.getPreEmitDiagnostics(program), ...emitted.diagnostics],
			{
				getCanonicalFileName: (file) => file,
				getCurrentDirectory: () => REPO_ROOT,
				getNewLine: () => '\n',
			},
		);

		// The emitted files are ES modules, and import the SDK by its package name.
		const sdk = join(outDir, 'node_modules', '@poli-page', 'sdk');
		mkdirSync(sdk, { recursive: true });
		writeFileSync(join(outDir, 'package.json'), '{"type":"module"}');
		writeFileSync(
			join(sdk, 'package.json'),
			'{"type":"module","exports":{".":"./index.js","./node":"./node.js"}}',
		);
		for (const entry of ['index.js', 'node.js']) {
			writeFileSync(join(sdk, entry), `export * from '../../../src/${entry}';\n`);
		}
	}, 120_000);

	afterAll(() => {
		rmSync(outDir, { recursive: true, force: true });
	});

	it('type-check against the SDK sources', () => {
		expect(diagnostics).toBe('');
	});

	const emitted = (file: string) => join(outDir, file.replace(/\.ts$/, '.js'));

	it.each(EXAMPLES)(
		'%s runs against the contract mocks',
		async (example) => {
			const contract = process.env.POLI_CONTRACT;
			expect(contract && existsSync(contract), 'POLI_CONTRACT names contract.json').toBe(true);
			// An example that reads or writes a file does it here.
			const cwd = join(outDir, 'run', example);
			const pdf = join(cwd, 'invoices', 'INV-001.pdf');
			mkdirSync(dirname(pdf), { recursive: true });
			writeFileSync(pdf, '%PDF-1.7\n');
			const env = {
				...process.env,
				POLI_CONTRACT: resolve(contract!),
				POLI_PAGE_API_KEY: `pp_sandbox_${'0'.repeat(32)}`,
			};
			const { stderr } = await promisify(execFile)(
				process.execPath,
				['--import', pathToFileURL(emitted(PRELOAD)).href, emitted(example)],
				{ cwd, env, timeout: 20_000 },
			);
			// An example that catches its own failure reports it there.
			expect(stderr).toBe('');
		},
		30_000,
	);
});
