// Preloaded (`node --import`) into each example that tests/docs-examples.test.ts runs: `fetch`
// answers from the happy-path (`*.ok`) cases of the pinned API contract, one per SDK method,
// so no example reaches the network.

import { readFileSync } from 'node:fs';

interface Answer {
	status: number;
	headers?: Record<string, string>;
	json?: unknown;
	text?: string;
	base64?: string;
}

interface Contract {
	cases: {
		kind: string;
		id: string;
		expect: { requests: { method: string; path: string }[] };
		responses: Answer[];
	}[];
}

/** Stands for the contract's `{{mock}}`: the host of its presigned URLs. */
const STORAGE_ORIGIN = 'http://storage.mock';

/** A request as `METHOD path`, whatever the document or file it names. */
function route(method: string, url: string): string {
	const path = new URL(url, STORAGE_ORIGIN).pathname
		.replace(/^\/v1\/documents\/[^/]+/, '/v1/documents/{id}')
		.replace(/^\/storage\/.*/, '/storage/{file}');
	return `${method} ${path}`;
}

const contract = JSON.parse(readFileSync(process.env.POLI_CONTRACT!, 'utf8')) as Contract;
const answers = new Map(
	contract.cases
		.filter((c) => c.kind === 'sdk' && c.id.endsWith('.ok'))
		.flatMap((c) =>
			c.expect.requests.map((req, i) => [route(req.method, req.path), c.responses[i]] as const),
		),
);

// The build defines it; the examples run the sources.
Object.assign(globalThis, { __SDK_VERSION__: '0.0.0-docs' });

globalThis.fetch = (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	const wanted = route(init?.method ?? 'GET', url);
	const answer = answers.get(wanted);
	if (answer === undefined) {
		// An example may catch the SDK's error: fail the run all the same.
		process.exitCode = 1;
		console.error(`no contract mock for ${wanted}`);
		return Promise.resolve(new Response(null, { status: 599 }));
	}
	const headers = new Headers(answer.headers);
	let body: ConstructorParameters<typeof Response>[0] = null;
	if (answer.json !== undefined) {
		body = JSON.stringify(answer.json).replaceAll('{{mock}}', STORAGE_ORIGIN);
		headers.set('content-type', 'application/json');
	} else if (answer.text !== undefined) {
		body = answer.text;
	} else if (answer.base64 !== undefined) {
		body = Buffer.from(answer.base64, 'base64');
	}
	return Promise.resolve(new Response(body, { status: answer.status, headers }));
};
