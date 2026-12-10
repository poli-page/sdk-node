/**
 * Tests of the demo contract routes of worker.mjs, with the real SDK on top of
 * a stubbed `fetch` that plays the Poli Page API and the presigned storage.
 *
 * `@poli-page/sdk` resolves to the repository's build, so build it first:
 *   npm run build:esm
 *   node --test demo/edge/cloudflare-worker/worker.test.mjs
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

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
};
const NOT_FOUND = { code: 'TEMPLATE_NOT_FOUND', message: 'Template does-not-exist not found' };

const env = { POLI_PAGE_API_KEY: 'pp_test', POLI_PAGE_BASE_URL: API, DEMO_ROUTES: '1' };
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
	// node:test has no `it.each`: the same three cases run over each route.
	for (const route of ['/render/pdf', '/render/stream', '/documents']) {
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

	it('POST /documents answers the descriptor as JSON', async () => {
		const res = await call('/documents', 'POST');
		assert.match(res.headers.get('content-type'), /^application\/json/);
		assert.deepEqual(await res.json(), DESCRIPTOR);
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

	it('DELETE /documents/{id} answers 204', async () => {
		const res = await call('/documents/doc_1', 'DELETE');
		assert.equal(res.status, 204);
		assert.deepEqual(apiCalls().map((c) => `${c.method} ${c.path}`), ['DELETE /v1/documents/doc_1']);
	});

	it('GET /documents/{id}/thumbnails passes width and format to the SDK', async () => {
		const res = await call('/documents/doc_1/thumbnails?width=320&format=png');
		assert.equal(res.status, 200);
		assert.equal((await res.json())[0].page, 1);
		assert.deepEqual(apiCalls()[0].body, { thumbnails: { width: 320, format: 'png' } });
	});

	it('GET /documents/{id}/thumbnails without parameters leaves every option to the API', async () => {
		await call('/documents/doc_1/thumbnails');
		assert.deepEqual(apiCalls()[0].body, {});
	});

	it('GET /documents/{id}/thumbnails treats empty width and format as unset', async () => {
		const res = await call('/documents/doc_1/thumbnails?width=&format=');
		assert.equal(res.status, 200);
		assert.deepEqual(apiCalls()[0].body, {});
	});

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

describe('without DEMO_ROUTES', () => {
	const closed = { POLI_PAGE_API_KEY: 'pp_test', POLI_PAGE_BASE_URL: API };

	for (const [method, path] of [
		['GET', '/render/pdf'],
		['GET', '/render/stream'],
		['POST', '/documents'],
		['GET', '/documents/doc_1'],
		['GET', '/documents/doc_1/preview'],
		['GET', '/documents/doc_1/thumbnails'],
		['DELETE', '/documents/doc_1'],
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

describe('GET /', () => {
	it('keeps answering the HTML report', async () => {
		const res = await call('/');
		assert.equal(res.status, 200);
		assert.match(res.headers.get('content-type'), /^text\/html/);
		assert.match(await res.text(), /Cloudflare Workers demo/);
	});
});
