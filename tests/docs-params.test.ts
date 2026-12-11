import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The docs extractor (scripts/extract-api) fails the Docs build when a
// reference method parameter has no TSDoc @param. That build runs only after
// merge, so this test applies the same rule in the PR's own CI: a public
// method or function parameter without a @param fails here, not on main.
// It checks the TypeDoc output directly (scripts/ is outside the root tsconfig).

interface Reflection {
	name: string;
	kind: number;
	comment?: { summary?: { text: string }[] };
	children?: Reflection[];
	signatures?: Reflection[];
	parameters?: Reflection[];
}

const REPO_ROOT = resolve(__dirname, '..');
const KIND = { Interface: 256, Class: 128, Function: 64, Method: 2048 } as const;

// Every (method or function, parameter) pair with no description.
function undescribed(node: Reflection, path: string[] = []): string[] {
	const here = [...path, node.name];
	const missing: string[] = [];
	const isCallable =
		node.kind === KIND.Function || node.kind === KIND.Method;
	if (isCallable) {
		for (const sig of node.signatures ?? []) {
			for (const p of sig.parameters ?? []) {
				const text = (p.comment?.summary ?? []).map((s) => s.text).join('').trim();
				if (!text) missing.push(`${here.join('.')}(${p.name})`);
			}
		}
	}
	for (const child of node.children ?? []) {
		missing.push(...undescribed(child, node.kind === 1 ? path : here));
	}
	return missing;
}

describe('reference docs: method parameters', () => {
	let outDir: string;
	let td: Reflection;

	beforeAll(() => {
		outDir = mkdtempSync(join(tmpdir(), 'typedoc-'));
		const json = join(outDir, 'typedoc.json');
		execFileSync('npx', ['typedoc', '--json', json], { cwd: REPO_ROOT, stdio: 'pipe' });
		td = JSON.parse(readFileSync(json, 'utf8')) as Reflection;
	}, 120_000);

	afterAll(() => {
		rmSync(outDir, { recursive: true, force: true });
	});

	it('gives every parameter of every public method and function a @param description', () => {
		expect(undescribed(td)).toEqual([]);
	});
});
