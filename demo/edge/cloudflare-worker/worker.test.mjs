/**
 * Tests of the demo contract routes of worker.mjs, with the real SDK on top of
 * a stubbed `fetch` that plays the Poli Page API and the presigned storage.
 *
 * `@poli-page/sdk` resolves to the repository's build, so build it first:
 *   npm run build:esm
 *   node --test demo/edge/cloudflare-worker/worker.test.mjs
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import worker from './worker.mjs';

const API = 'https://api.test';
const PDF_URL = 'https://storage.test/doc.pdf';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 demo');
const DESCRIPTOR = {
	documentId: 'doc_1',
	organizationId: 'org_1',
	projectId: 'prj_1',
	projectSlug: 'getting-started',
	templateId: 'tpl_1',
	templateSlug: 'welcome',
	environment: 'sandbox',
	apiKeyId: null,
	format: 'A4',
	pageCount: 1,
	sizeBytes: 13,
	sha256: null,
	presignedPdfUrl: PDF_URL,
	expiresAt: '2026-01-01T00:00:00Z',
	deleteAfter: null,
	storage: null,
};
const SHA256 = 'a'.repeat(64);
const PROOF = { proof: { documentId: 'doc_2' }, jws: 'a.b.c' };
const IDENTITY = { auth: { type: 'api_key' }, key: { id: 'key_1' }, org: { id: 'org_1' } };
const NOT_FOUND = { code: 'TEMPLATE_NOT_FOUND', message: 'Template does-not-exist not found' };

const PUBLIC = fileURLToPath(new URL('./public', import.meta.url));
const manifest = JSON.parse(readFileSync(`${PUBLIC}/demo-manifest.json`, 'utf8'));

/** Whitespace-normalized, so a manifest `code` may be indented differently from the source. */
const normalize = (text) => text.replace(/\s+/g, ' ').trim();

/** Stands in for Wrangler's `[assets]` binding: serves `public/` from disk. */
const ASSETS = {
	async fetch(request) {
		const { pathname } = new URL(request.url);
		try {
			const body = await readFile(`${PUBLIC}${pathname}`);
			const type = pathname.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8';
			return new Response(body, { headers: { 'content-type': type } });
		} catch {
			return new Response('not found', { status: 404 });
		}
	},
};

const env = { POLI_PAGE_API_KEY: 'pp_test', POLI_PAGE_BASE_URL: API, DEMO_ROUTES: '1', ASSETS };
const realFetch = globalThis.fetch;
let calls;

/** The `{ method, path, body }` of each API call the stub received, in order. */
const apiCalls = () => calls.filter((c) => new URL(c.url).origin === API);

function json(body, status = 200, headers = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', ...headers },
	});
}

beforeEach(() => {
	calls = [];
	globalThis.fetch = async (url, init = {}) => {
		url = String(url);
		const body = init.body ? JSON.parse(init.body) : undefined;
		calls.push({ url, method: init.method ?? 'GET', path: new URL(url).pathname, body });
		if (url === PDF_URL) return new Response(PDF_BYTES, { headers: { 'content-type': 'application/pdf' } });
		if (url === `${API}/v1/me`) return json(IDENTITY);
		if (url === `${API}/v1/preview`) {
			return body.template === 'does-not-exist'
				? json(NOT_FOUND, 404)
				: new Response('<html>template</html>', { headers: { 'x-document-page-count': '1' } });
		}
		if (url === `${API}/v1/documents/doc_2`) return json({ ...DESCRIPTOR, documentId: 'doc_2', sha256: SHA256 });
		if (url === `${API}/v1/documents/doc_2/proof`) return json(PROOF);
		if (url === `${API}/v1/integrity/verify`) return json({ matches: [] });
		if (url === `${API}/v1/render`) {
			return body.template === 'does-not-exist' ? json(NOT_FOUND, 404) : json(DESCRIPTOR);
		}
		if (url === `${API}/v1/documents/doc_1` && init.method === 'DELETE') return new Response(null, { status: 204 });
		if (url === `${API}/v1/documents/doc_1`) return json(DESCRIPTOR);
		if (url === `${API}/v1/documents/doc_1/preview`) {
			return new Response('<html>preview</html>', { headers: { 'x-document-page-count': '2' } });
		}
		if (url === `${API}/v1/documents/doc_1/thumbnails`) {
			return json({ thumbnails: [{ page: 1, width: 320, height: 452, contentType: 'image/png', data: 'AAAA' }] });
		}
		throw new Error(`unexpected fetch ${init.method ?? 'GET'} ${url}`);
	};
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

const call = (path, method = 'GET') => worker.fetch(new Request(`https://demo.test${path}`, { method }), env);

const DEFAULT_INPUT = { project: 'getting-started', template: 'welcome', data: { name: 'SDK Demo' } };

describe('render routes', () => {
	// node:test has no `it.each`: the same cases run over each route.
	for (const route of ['/render/pdf', '/render/stream', '/render/preview', '/documents']) {
		const method = route === '/documents' ? 'POST' : 'GET';

		it(`${method} ${route} without parameters renders the default input`, async () => {
			const res = await call(route, method);
			assert.equal(res.status, 200);
			assert.deepEqual(apiCalls()[0].body, DEFAULT_INPUT);
		});

		it(`${method} ${route} takes project, template and name from the query`, async () => {
			const res = await call(`${route}?project=my-proj&template=invoice&name=Ada`, method);
			assert.equal(res.status, 200);
			assert.deepEqual(apiCalls()[0].body, {
				project: 'my-proj',
				template: 'invoice',
				data: { name: 'Ada' },
			});
		});

		it(`${method} ${route} answers the 404 TEMPLATE_NOT_FOUND payload for an unknown template`, async () => {
			const res = await call(`${route}?template=does-not-exist`, method);
			assert.equal(res.status, 404);
			const payload = await res.json();
			assert.equal(payload.code, 'TEMPLATE_NOT_FOUND');
			assert.equal(payload.status, 404);
		});
	}

	it('GET /render/pdf answers the PDF bytes as application/pdf', async () => {
		const res = await call('/render/pdf');
		assert.equal(res.headers.get('content-type'), 'application/pdf');
		assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PDF_BYTES);
	});

	it('GET /render/stream answers the streamed PDF bytes as application/pdf', async () => {
		const res = await call('/render/stream');
		assert.equal(res.headers.get('content-type'), 'application/pdf');
		assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PDF_BYTES);
	});

	it('GET /render/preview answers the HTML as text/html', async () => {
		const res = await call('/render/preview');
		assert.match(res.headers.get('content-type'), /^text\/html/);
		assert.equal(await res.text(), '<html>template</html>');
	});

	it('POST /documents answers the descriptor as JSON, with the `id` the demo page reads', async () => {
		const res = await call('/documents', 'POST');
		assert.match(res.headers.get('content-type'), /^application\/json/);
		assert.deepEqual(await res.json(), { id: DESCRIPTOR.documentId, ...DESCRIPTOR });
	});
});

describe('document routes', () => {
	it('GET /documents/{id} answers the refreshed descriptor as JSON', async () => {
		const res = await call('/documents/doc_1');
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), DESCRIPTOR);
		assert.deepEqual(apiCalls().map((c) => `${c.method} ${c.path}`), ['GET /v1/documents/doc_1']);
	});

	it('GET /documents/{id}/preview answers the stored HTML and page count as JSON', async () => {
		const res = await call('/documents/doc_1/preview');
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { html: '<html>preview</html>', pageCount: 2 });
	});

	it('GET /documents/{id}/proof answers the proof and its JWS as JSON', async () => {
		const res = await call('/documents/doc_2/proof');
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), PROOF);
	});

	it('GET /documents/{id}/verify looks up the SHA-256 of the stored document', async () => {
		const res = await call('/documents/doc_2/verify');
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { matches: [] });
		assert.deepEqual(apiCalls().map((c) => c.path), ['/v1/documents/doc_2', '/v1/integrity/verify']);
		assert.deepEqual(apiCalls()[1].body, { sha256: SHA256 });
	});

	it('GET /documents/{id}/verify answers 404 when the document has no SHA-256', async () => {
		const res = await call('/documents/doc_1/verify');
		assert.equal(res.status, 404);
		assert.equal(apiCalls().length, 1);
	});

	it('DELETE /documents/{id} answers 204', async () => {
		const res = await call('/documents/doc_1', 'DELETE');
		assert.equal(res.status, 204);
		assert.deepEqual(apiCalls().map((c) => `${c.method} ${c.path}`), ['DELETE /v1/documents/doc_1']);
	});

	it('GET /documents/{id}/thumbnails passes shortSide and format to the SDK', async () => {
		const res = await call('/documents/doc_1/thumbnails?shortSide=320&format=png');
		assert.equal(res.status, 200);
		assert.equal((await res.json())[0].page, 1);
		assert.deepEqual(apiCalls()[0].body, { thumbnails: { shortSide: 320, format: 'png' } });
	});

	it('GET /documents/{id}/thumbnails without parameters leaves every option to the API', async () => {
		await call('/documents/doc_1/thumbnails');
		assert.deepEqual(apiCalls()[0].body, {});
	});

	// node:test has no `it.each`: the same case runs over each query.
	for (const [name, query] of [
		['treats empty shortSide and format as unset', 'shortSide=&format='],
		['ignores the deprecated width', 'width=300'],
	]) {
		it(`GET /documents/{id}/thumbnails ${name}`, async () => {
			const res = await call(`/documents/doc_1/thumbnails?${query}`);
			assert.equal(res.status, 200);
			assert.deepEqual(apiCalls()[0].body, {});
		});
	}

	it('answers an unknown route 404', async () => {
		const res = await call('/documents/doc_1/nope');
		assert.equal(res.status, 404);
	});

	for (const [method, path] of [['GET', '/documents/%E0'], ['PUT', '/documents/%'], ['DELETE', '/documents/%E0/preview']]) {
		it(`answers ${method} ${path} (malformed percent-escape) 404 without calling the API`, async () => {
			const res = await call(path, method);
			assert.equal(res.status, 404);
			assert.equal(apiCalls().length, 0);
		});
	}
});

it('GET /me answers the identity of the API key as JSON', async () => {
	const res = await call('/me');
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), IDENTITY);
});

describe('without DEMO_ROUTES', () => {
	const closed = { POLI_PAGE_API_KEY: 'pp_test', POLI_PAGE_BASE_URL: API };

	for (const [method, path] of [
		['GET', '/render/pdf'],
		['GET', '/render/stream'],
		['GET', '/render/preview'],
		['POST', '/documents'],
		['GET', '/documents/doc_1'],
		['GET', '/documents/doc_1/preview'],
		['GET', '/documents/doc_1/thumbnails'],
		['GET', '/documents/doc_1/proof'],
		['GET', '/documents/doc_1/verify'],
		['DELETE', '/documents/doc_1'],
		['GET', '/me'],
	]) {
		it(`answers ${method} ${path} 404 without calling the API`, async () => {
			const res = await worker.fetch(new Request(`https://demo.test${path}`, { method }), closed);
			assert.equal(res.status, 404);
			assert.equal(apiCalls().length, 0);
		});
	}

	it('keeps answering GET /errors/not-found', async () => {
		const res = await worker.fetch(new Request('https://demo.test/errors/not-found'), closed);
		assert.equal(res.status, 404);
		assert.equal((await res.json()).code, 'TEMPLATE_NOT_FOUND');
	});
});

describe('GET /errors/not-found', () => {
	it('answers the 404 TEMPLATE_NOT_FOUND payload', async () => {
		const res = await call('/errors/not-found');
		assert.equal(res.status, 404);
		assert.equal((await res.json()).code, 'TEMPLATE_NOT_FOUND');
	});
});

describe('the demo page', () => {
	it('GET / answers the kit page', async () => {
		const res = await call('/');
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type'), /^text\/html/);
		assert.equal(await res.text(), await readFile(`${PUBLIC}/poli-demo/index.html`, 'utf8'));
	});

	it('GET /demo-manifest.json answers the manifest', async () => {
		const res = await call('/demo-manifest.json');
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type'), /^application\/json/);
		assert.deepEqual(await res.json(), manifest);
	});

	it('answers / and the manifest without DEMO_ROUTES', async () => {
		for (const path of ['/', '/demo-manifest.json']) {
			const res = await worker.fetch(new Request(`https://demo.test${path}`), { ...env, DEMO_ROUTES: undefined });
			assert.equal(res.status, 200);
		}
	});
});

describe('the manifest', () => {
	const workerSource = normalize(readFileSync(new URL('./worker.mjs', import.meta.url), 'utf8'));

	it('names the framework and the pinned package', () => {
		assert.equal(manifest.framework, 'Node.js (edge)');
		assert.equal(manifest.package, '@poli-page/sdk');
		assert.equal(manifest.docs, 'https://poli-page.github.io/sdk-node/');
	});

	it('pins the version of the package the demo depends on', () => {
		const sdk = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
		assert.equal(manifest.version, sdk.version);
	});

	it('lists one call per route of the app', () => {
		assert.deepEqual(
			manifest.calls.map((c) => `${c.group}: ${c.method} ${c.route}`),
			[
				'Render: GET /render/pdf',
				'Render: GET /render/stream',
				'Render: GET /render/preview',
				'Documents: POST /documents',
				'Documents: GET /documents/{id}',
				'Documents: GET /documents/{id}/preview',
				'Documents: GET /documents/{id}/thumbnails',
				'Documents: GET /documents/{id}/proof',
				'Documents: GET /documents/{id}/verify',
				'Documents: DELETE /documents/{id}',
				'Identity: GET /me',
				'Errors: GET /errors/not-found',
			],
		);
	});

	it('marks the calls that store, need and delete a document', () => {
		const flags = Object.fromEntries(manifest.calls.map((c) => [c.id, [c.storesDocument, c.needsDocument, c.deletesDocument]]));
		assert.deepEqual(flags['documents-store'], [true, undefined, undefined]);
		assert.deepEqual(flags['documents-delete'], [undefined, true, true]);
		assert.deepEqual(
			manifest.calls.filter((c) => c.needsDocument).map((c) => c.id),
			['documents-get', 'documents-preview', 'documents-thumbnails', 'documents-proof', 'documents-verify', 'documents-delete'],
		);
	});

	for (const { id, code } of manifest.calls) {
		it(`shows the ${id} code verbatim from worker.mjs`, () => {
			assert.ok(workerSource.includes(normalize(code)), `not found in worker.mjs: ${code}`);
		});
	}
});

describe('the vendored poli-demo kit', () => {
	const stamp = JSON.parse(readFileSync(`${PUBLIC}/poli-demo/STAMP.json`, 'utf8'));

	for (const [file, sha256] of Object.entries(stamp.files)) {
		it(`${file} matches STAMP.json`, () => {
			const actual = createHash('sha256').update(readFileSync(`${PUBLIC}/poli-demo/${file}`)).digest('hex');
			assert.equal(actual, sha256);
		});
	}
});
