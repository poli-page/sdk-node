// Integrations depend on a commit of main, not on a release:
// `npm install --allow-git=root git+https://github.com/poli-page/sdk-node.git#<commit>`. This
// installs HEAD that way into an empty project and uses what landed there. npm builds the SDK
// from its dev dependencies on the way: this needs git, npm and the network.

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execute = promisify(execFile);

const root = resolve(__dirname, '..');

/**
 * A consumer's shell: none of the `npm_*` settings of the `npm test` that runs this (the
 * `ignore-scripts` of .npmrc among them, which would skip the build), and none of the `GIT_*`
 * a git hook sets.
 */
const env = Object.fromEntries(
	Object.entries(process.env).filter(([name]) => !/^(npm|git)_/i.test(name)),
);

/** Calls one method of each entry point and prints the `User-Agent` the build sends. */
const CONSUMER = `
import { PoliPage } from '@poli-page/sdk';
import { renderToFile } from '@poli-page/sdk/node';

let userAgent;
globalThis.fetch = async (url, init) => {
	userAgent = new Headers(init.headers).get('user-agent');
	return new Response('{}');
};
await new PoliPage({ apiKey: 'pp_sandbox_test' }).auth.whoami();
console.log(typeof renderToFile, userAgent);
`;

describe('installing the SDK from a commit', () => {
	let consumer: string;
	let version: string;

	beforeAll(async () => {
		consumer = await mkdtemp(join(tmpdir(), 'poli-git-install-'));
		await writeFile(join(consumer, 'package.json'), '{ "private": true, "type": "module" }');
		const git = async (...args: string[]) =>
			(await execute('git', args, { cwd: root, env })).stdout.trim();
		version = (JSON.parse(await git('show', 'HEAD:package.json')) as { version: string }).version;
		const commit = `git+${pathToFileURL(root).href}#${await git('rev-parse', 'HEAD')}`;
		// npm 12 refuses a git dependency unless told to; npm 10 and 11 need no flag.
		// On Windows `npm` is a .cmd file, which only a shell runs.
		await execute('npm', ['install', '--allow-git=root', '--no-audit', '--no-fund', commit], {
			cwd: consumer,
			env,
			shell: process.platform === 'win32',
		});
	}, 300_000);

	afterAll(() => rm(consumer, { recursive: true, force: true }));

	it('gives the version of that commit', async () => {
		const installed = join(consumer, 'node_modules', '@poli-page', 'sdk', 'package.json');
		expect(JSON.parse(await readFile(installed, 'utf8'))).toMatchObject({ version });
	});

	it('gives a build of both entry points that carries that version', async () => {
		await writeFile(join(consumer, 'use.js'), CONSUMER);
		const { stdout } = await execute(process.execPath, ['use.js'], { cwd: consumer, env });
		expect(stdout.trim()).toBe(`function poli-page-sdk-node/${version}`);
	});
});
