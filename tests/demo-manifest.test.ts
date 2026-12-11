import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The edge demo page shows `manifest.package manifest.version` as the SDK it
// runs, and the demo always runs this repository's own build. The edge demo's
// own test is not run by CI, so this one fails the release PR that bumps
// package.json without the manifest.

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;

describe('the edge demo manifest', () => {
	it('names this package and its current version', () => {
		const pkg = read('package.json');
		const manifest = read('demo/edge/cloudflare-worker/public/demo-manifest.json');
		expect({ package: manifest.package, version: manifest.version }).toEqual({
			package: pkg.name,
			version: pkg.version,
		});
	});
});
