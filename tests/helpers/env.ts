/**
 * `process.env` without the variables `dropped` matches, for a child process that must not
 * inherit them: a git hook sets `GIT_DIR`, which would point git at this repository.
 */
export function envWithout(dropped: RegExp): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !dropped.test(name)));
}
