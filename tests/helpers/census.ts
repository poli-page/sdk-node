// The two checks of the API contract mirror. The census (`census/census.py`) compares the SDK's
// public methods, params and error codes with contract.json, both ways. `check-consumer.py docs`
// checks that the docs cover them, and `check-consumer.py manifest` that a demo lists every demo route
// of the contract. Both are fetched at the commit `api-contract.pin` names, and the
// census's grammars are installed into a temporary virtual environment: this needs git, Python 3.9+
// and the network.

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { envWithout } from './env.js';

const execute = promisify(execFile);

const MIRROR = 'https://github.com/poli-page/api-contract.git';
const WINDOWS = process.platform === 'win32';

export interface Census {
	/** Runs the census on the SDK at `root`, with its `surface.map`: one line per problem. */
	run(root: string): Promise<string[]>;
	/** Runs `check-consumer.py docs` on the SDK at `root`: one line per problem. */
	docs(root: string): Promise<string[]>;
	/**
	 * Runs `check-consumer.py manifest` on a demo manifest of the SDK at `root`, for a runtime
	 * without a filesystem (`--no-file-helper`): one line per problem. It reads the files of git's
	 * index, not the working tree: stage a change to have it checked.
	 */
	manifest(root: string, file: string): Promise<string[]>;
	remove(): Promise<void>;
}

export async function installCensus(pinPath: string, contractPath: string): Promise<Census> {
	const [commit] = (await readFile(pinPath, 'utf8')).split(' ');
	const directory = await mkdtemp(join(tmpdir(), 'poli-census-'));
	const env = envWithout(/^GIT_/);
	const git = (...args: string[]) => execute('git', args, { cwd: directory, env });
	const system = WINDOWS ? 'python' : 'python3';
	const python = join(directory, 'venv', ...(WINDOWS ? ['Scripts', 'python.exe'] : ['bin', 'python']));
	const remove = () => rm(directory, { recursive: true, force: true });
	try {
		await git('init', '-q');
		await git('fetch', '-q', '--depth=1', MIRROR, commit);
		await git('checkout', '-q', 'FETCH_HEAD', '--', 'census', 'check-consumer.py');

		await execute(system, ['-m', 'venv', join(directory, 'venv')]);
		const requirements = join(directory, 'census', 'requirements.txt');
		await execute(python, ['-m', 'pip', 'install', '-q', '--require-hashes', '-r', requirements]);
	} catch (err) {
		await remove();
		throw err;
	}

	const problems = async (interpreter: string, args: string[], root: string) => {
		try {
			await execute(interpreter, args, {
				cwd: root,
				env: { ...env, POLI_CONTRACT: resolve(contractPath) },
			});
			return [];
		} catch (err) {
			// Exit 1 lists the problems on stdout; with nothing there, the script itself failed.
			const { code, stdout } = err as { code?: unknown; stdout?: string };
			if (code !== 1 || !stdout) throw err;
			return stdout.trim().split(/\r?\n/);
		}
	};

	return {
		run: (root) => problems(python, [join(directory, 'census', 'census.py')], root),
		async docs(root) {
			// The check takes the last release from the newest `vX.Y.Z` tag merged into HEAD: a
			// CHANGELOG section of a version not tagged yet, as on a release branch, counts as
			// its unreleased entry. CI checks out a single commit, without history or tags.
			const inRoot = async (...args: string[]) =>
				(await execute('git', args, { cwd: root, env })).stdout.trim();
			if ((await inRoot('rev-parse', '--is-shallow-repository')) === 'true') {
				const head = await inRoot('rev-parse', 'HEAD');
				await inRoot('fetch', '-q', '--unshallow', '--tags', 'origin', head);
			}
			return problems(system, [join(directory, 'check-consumer.py'), 'docs'], root);
		},
		async manifest(root, file) {
			// The check hashes the bytes of the demo kit, and `core.autocrlf` (Windows) rewrites its
			// line endings on checkout: run it on the files as git holds them.
			const copy = await mkdtemp(join(tmpdir(), 'poli-manifest-'));
			const inDirectory = (cwd: string, ...args: string[]) =>
				execute('git', ['-c', 'core.autocrlf=false', ...args], { cwd, env });
			try {
				await inDirectory(root, 'checkout-index', '--all', `--prefix=${copy}/`);
				await inDirectory(copy, 'init', '-q');
				await inDirectory(copy, 'add', '--all', '--force');
				const args = [join(directory, 'check-consumer.py'), 'manifest', '--no-file-helper', file];
				return await problems(system, args, copy);
			} finally {
				await rm(copy, { recursive: true, force: true });
			}
		},
		remove,
	};
}
