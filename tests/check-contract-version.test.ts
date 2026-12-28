// `scripts/check-contract-version.sh` refuses a release that removes a public symbol without a
// major bump. Each case runs a copy of the script in a small SDK of its own, against local
// repositories that stand for the SDK's releases and for the API contract.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envWithout } from './helpers/env.js';

const execute = promisify(execFile);

const root = resolve(__dirname, '..');

const env = envWithout(/^GIT_/);

type Files = Record<string, string>;

const ENTRIES = {
	'.': { import: { default: './dist/index.js' } },
	'./node': { import: { default: './dist/node.js' } },
};

const manifest = (version: string, exports: object = ENTRIES) =>
	JSON.stringify({ version, type: 'module', exports });

/** The SDK as v0.19.0 released it. */
const RELEASED: Files = {
	'package.json': manifest('0.19.0'),
	'src/types.ts': `
export interface RenderNamespace {
	pdf(): void;
	preview(): void;
}
export type Code = 'GONE' | 'NOT_FOUND' | (string & {});
export type Options = { retries?: number } & { timeout?: number };
export type Shape = { kind: 'a'; width: number } | { kind: 'b'; height: number };
`,
	'src/index.ts': `
export type { RenderNamespace, Code, Options, Shape } from './types.js';
export class Client {
	#key = '';
	private retries = 0;
	private static made = 0;
	static create(): void {}
	send(): void {}
}
`,
	'src/node.ts': `
export function renderToFile(): void {}
export function verifyFile(): void {}
`,
	'src/internal.ts': 'export function helper(): void {}\n',
};

/** `RELEASED` with `from` replaced by `to` in one file. */
function edit(file: string, from: string, to = ''): Files {
	const source = RELEASED[file];
	if (!source.includes(from)) throw new Error(`${file} has no ${from}`);
	return { [file]: source.replace(from, to) };
}

const WITHOUT_RENDER_TO_FILE = edit('src/node.ts', 'export function renderToFile(): void {}\n');

async function write(directory: string, files: Files): Promise<void> {
	for (const [path, content] of Object.entries(files)) {
		await mkdir(dirname(join(directory, path)), { recursive: true });
		await writeFile(join(directory, path), content);
	}
}

async function git(directory: string, ...args: string[]): Promise<string> {
	const identity = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
	const unsigned = ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false'];
	const { stdout } = await execute('git', [...identity, ...unsigned, ...args], {
		cwd: directory,
		env,
	});
	return stdout.trim();
}

async function commit(directory: string, files: Files): Promise<void> {
	await write(directory, files);
	await git(directory, 'add', '-A');
	await git(directory, 'commit', '-q', '--allow-empty', '-m', 'release');
}

// A repin that leaves the version behind makes the release check refuse main.
it('package.json has the major.minor of the pinned contract', async () => {
	const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
		version: string;
	};
	const [, label] = (await readFile(join(root, 'api-contract.pin'), 'utf8')).split(/\s+/);
	const majorMinor = (semver: string) => semver.split('.').slice(0, 2).join('.');
	expect(majorMinor(version)).toBe(majorMinor(label.replace(/^v/, '')));
});

// The release scripts run on Linux and macOS only.
describe.skipIf(process.platform === 'win32')('check-contract-version.sh, public symbols', () => {
	let sandbox: string;
	let releases: string;
	let contract: string;
	let pin: string;

	beforeAll(async () => {
		sandbox = await mkdtemp(join(tmpdir(), 'poli-release-check-'));
		releases = join(sandbox, 'releases');
		contract = join(sandbox, 'contract');
		await mkdir(releases);
		await mkdir(contract);

		// Every tag but v0.19.0 has a symbol no case has: comparing with one of them fails.
		await git(releases, 'init', '-q');
		await commit(releases, {
			...RELEASED,
			'src/node.ts': `${RELEASED['src/node.ts']}export function old(): void {}\n`,
		});
		for (const tag of ['v0.18.0', 'v0.19.1-rc.1', 'v0.30.0']) await git(releases, 'tag', tag);
		await commit(releases, RELEASED);
		await git(releases, 'tag', '-a', '-m', 'v0.19.0', 'v0.19.0');

		await git(contract, 'init', '-q');
		await commit(contract, {});
		for (const tag of ['v0.19.0', 'v0.29.0', 'v1.0.0']) await git(contract, 'tag', tag);
		pin = `${await git(contract, 'rev-parse', 'HEAD')} v0.19.0\n`;
	});

	afterAll(() => rm(sandbox, { recursive: true, force: true }));

	/** Runs the script on `RELEASED` with `changes`, at `version` unless they say otherwise. */
	async function check(
		changes: Files,
		{ args = [] as string[], version = '0.29.0', remote = releases } = {},
	): Promise<{ status: number; removed: string[]; output: string; leftovers: string[] }> {
		const sdk = await mkdtemp(join(sandbox, 'sdk-'));
		await write(sdk, {
			...RELEASED,
			'package.json': manifest(version),
			'api-contract.pin': pin,
			...changes,
		});
		await mkdir(join(sdk, 'scripts'));
		const script = join(sdk, 'scripts', 'check-contract-version.sh');
		await copyFile(join(root, 'scripts', 'check-contract-version.sh'), script);
		await symlink(join(root, 'node_modules'), join(sdk, 'node_modules'));
		const temporary = await mkdtemp(join(sandbox, 'tmp-'));

		let status = 0;
		let output: string;
		try {
			const run = await execute('bash', [script, ...args], {
				env: {
					...env,
					TMPDIR: temporary,
					SDK_REMOTE: pathToFileURL(remote).href,
					API_CONTRACT_REMOTE: pathToFileURL(contract).href,
				},
			});
			output = run.stdout + run.stderr;
		} catch (err) {
			const failed = err as { code: number; stdout: string; stderr: string };
			status = failed.code;
			output = failed.stdout + failed.stderr;
		}
		const removed = output
			.split('\n')
			.filter((line) => line.startsWith('  '))
			.map((line) => line.trim());
		return { status, removed, output, leftovers: await readdir(temporary) };
	}

	it.each<[string, Files]>([
		['nothing changed', {}],
		['a new export', edit('src/node.ts', '\nexport', '\nexport const added = 1;\nexport')],
		[
			'removed private members',
			edit('src/index.ts', "#key = '';\n\tprivate retries = 0;\n\tprivate static made = 0;"),
		],
		['a removed internal function', { 'src/internal.ts': '' }],
		[
			'an interface rewritten as an intersection',
			edit(
				'src/types.ts',
				`export interface RenderNamespace {
	pdf(): void;
	preview(): void;
}`,
				'export type RenderNamespace = { pdf(): void } & { preview(): void };',
			),
		],
		[
			'a union merged into one shape',
			edit(
				'src/types.ts',
				"{ kind: 'a'; width: number } | { kind: 'b'; height: number }",
				"{ kind: 'a' | 'b'; width?: number; height?: number }",
			),
		],
	])('passes with %s', async (_name, changes) => {
		const result = await check(changes);
		expect(result.status, result.output).toBe(0);
		expect(result.output).toContain('no public symbol removed since v0.19.0');
	}, 30_000);

	it.each<[string, Files, string[]]>([
		['an export', WITHOUT_RENDER_TO_FILE, ['./node renderToFile']],
		[
			'a method of an exported interface',
			edit('src/types.ts', 'preview(): void;'),
			['. RenderNamespace.preview'],
		],
		[
			'a public method of an exported class',
			edit('src/index.ts', 'send(): void {}'),
			['. Client.send'],
		],
		['a literal of an exported union', edit('src/types.ts', "'GONE' | "), [". Code.'GONE'"]],
		[
			'a member of an exported intersection',
			edit('src/types.ts', ' & { timeout?: number }'),
			['. Options.timeout'],
		],
		[
			'a public static method of an exported class',
			edit('src/index.ts', 'static create(): void {}'),
			['. Client.create (static)'],
		],
		[
			'an entry point',
			{ 'package.json': manifest('0.29.0', { '.': ENTRIES['.'] }) },
			['./node renderToFile', './node verifyFile'],
		],
	])('fails on the removal of %s without a major bump', async (_name, changes, removed) => {
		const result = await check(changes);
		expect(result.status, result.output).toBe(1);
		expect(result.removed).toEqual(removed);
	}, 30_000);

	it.each<[string, Files, number]>([
		['passes', {}, 0],
		['fails', WITHOUT_RENDER_TO_FILE, 1],
	])('leaves no temporary file behind when it %s', async (_name, changes, status) => {
		const result = await check(changes);
		expect(result.status, result.output).toBe(status);
		expect(result.leftovers).toEqual([]);
	}, 30_000);

	it('passes with a removal in a new major', async () => {
		const result = await check(WITHOUT_RENDER_TO_FILE, { version: '1.0.0' });
		expect(result.status, result.output).toBe(0);
	}, 30_000);

	it.each<[string, number]>([
		['0.19.1', 1],
		['v1.0.0', 0],
	])('checks the version a release gives, %s, after its contract', async (release, status) => {
		// package.json says otherwise: the argument wins.
		const version = status === 0 ? '0.29.0' : '1.0.0';
		const result = await check(WITHOUT_RENDER_TO_FILE, { args: [release], version });
		expect(result.status, result.output).toBe(status);
		expect(result.output).toContain('matches release');
	}, 30_000);

	it('passes when no release comes before this one', async () => {
		const result = await check(WITHOUT_RENDER_TO_FILE, { version: '0.18.0' });
		expect(result.status, result.output).toBe(0);
		expect(result.output).toContain('no release before v0.18.0');
	}, 30_000);

	it('fails when the releases cannot be listed', async () => {
		const result = await check({}, { remote: join(sandbox, 'absent') });
		expect(result.status, result.output).toBe(1);
		expect(result.output).toContain('cannot list the tags of');
	}, 30_000);
});
