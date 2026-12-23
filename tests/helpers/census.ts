// The census of the API contract mirror (`census/census.py`): it compares the SDK's public
// methods, params and error codes with contract.json, both ways. It is fetched at the commit
// `api-contract.pin` names, and its grammars are installed into a temporary virtual
// environment: this needs git, Python 3.9+ and the network.

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

const MIRROR = 'https://github.com/poli-page/api-contract.git';
const WINDOWS = process.platform === 'win32';

export interface Census {
	/** Runs the census on the SDK at `root`, with its `surface.map`: one line per problem. */
	run(root: string): Promise<string[]>;
	remove(): Promise<void>;
}

export async function installCensus(pinPath: string, contractPath: string): Promise<Census> {
	const [commit] = (await readFile(pinPath, 'utf8')).split(' ');
	const directory = await mkdtemp(join(tmpdir(), 'poli-census-'));
	// A git hook sets GIT_DIR, which would point these commands at the SDK's own repository.
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
	);
	const git = (...args: string[]) => execute('git', args, { cwd: directory, env });
	const python = join(directory, 'venv', ...(WINDOWS ? ['Scripts', 'python.exe'] : ['bin', 'python']));
	const remove = () => rm(directory, { recursive: true, force: true });
	try {
		await git('init', '-q');
		await git('fetch', '-q', '--depth=1', MIRROR, commit);
		await git('checkout', '-q', 'FETCH_HEAD', '--', 'census');

		await execute(WINDOWS ? 'python' : 'python3', ['-m', 'venv', join(directory, 'venv')]);
		const requirements = join(directory, 'census', 'requirements.txt');
		await execute(python, ['-m', 'pip', 'install', '-q', '--require-hashes', '-r', requirements]);
	} catch (err) {
		await remove();
		throw err;
	}

	return {
		async run(root) {
			try {
				await execute(python, [join(directory, 'census', 'census.py')], {
					cwd: root,
					env: { ...process.env, POLI_CONTRACT: resolve(contractPath) },
				});
				return [];
			} catch (err) {
				// Exit 1 lists the problems on stdout; with nothing there, the script itself failed.
				const { code, stdout } = err as { code?: unknown; stdout?: string };
				if (code !== 1 || !stdout) throw err;
				return stdout.trim().split(/\r?\n/);
			}
		},
		remove,
	};
}
