import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import {
	renderPdf,
	renderPdfStream,
	renderDocument,
	renderPreview,
	createRenderNamespace,
	type SdkContext,
} from '../src/render.js';
import { PoliPage, PoliPageError, type Diagnostic } from '../src/index.js';
import { parseJsonAnswer } from '../src/internal/http.js';

let server: Server;
let baseUrl: string;
let lastRequest: { method: string; path: string; headers: Record<string, string>; body: string };
let renderRequestBody: string | undefined;
let mockHandler: (req: IncomingMessage, res: ServerResponse) => void;

function setMockHandler(handler: typeof mockHandler) {
	mockHandler = handler;
}

function defaultHandler(_req: IncomingMessage, res: ServerResponse) {
	res.writeHead(404);
	res.end();
}

beforeAll(async () => {
	mockHandler = defaultHandler;
	server = createServer((req, res) => {
		let body = '';
		req.on('data', (chunk) => (body += chunk));
		req.on('end', () => {
			lastRequest = {
				method: req.method ?? '',
				path: req.url ?? '',
				headers: req.headers as Record<string, string>,
				body,
			};
			if (req.url === '/v1/render') {
				renderRequestBody = body;
			}
			mockHandler(req, res);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, () => resolve()));
	const addr = server.address();
	if (typeof addr === 'object' && addr) baseUrl = `http://localhost:${addr.port}`;
});

afterEach(() => {
	mockHandler = defaultHandler;
	renderRequestBody = undefined;
});

afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

/**
 * Build a real `SdkContext` whose verb callables perform actual HTTP calls
 * against the mock server above. Bypasses the PoliPage class so render
 * functions can be tested in isolation from retry/hooks/etc.
 *
 * All SDK POSTs against the deployed API return JSON (the PDF bytes
 * come from a separate presigned-URL fetch), so the accept header is
 * always `application/json`.
 */
function buildCtx(): SdkContext {
	return {
		timeout: 5_000,
		json: parseJsonAnswer,
		async post(path, body, signal, idempotencyKey) {
			return fetch(`${baseUrl}${path}`, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json',
					'idempotency-key': idempotencyKey ?? 'test-key',
				},
				body: JSON.stringify(body),
				signal,
			});
		},
		async get(path, signal) {
			return fetch(`${baseUrl}${path}`, {
				method: 'GET',
				headers: { accept: 'application/json' },
				signal,
			});
		},
		async delete(path, signal) {
			return fetch(`${baseUrl}${path}`, {
				method: 'DELETE',
				headers: { accept: 'application/json' },
				signal,
			});
		},
	};
}

const sampleDescriptor = {
	documentId: 'doc_abc123',
	organizationId: 'org_xyz',
	projectId: 'proj_42',
	projectSlug: 'billing',
	templateId: 'tpl_invoice_v1',
	templateSlug: 'invoice',
	environment: 'live',
	apiKeyId: 'key_live_abc',
	format: 'A4',
	orientation: 'portrait',
	locale: 'en-US',
	pageCount: 2,
	sizeBytes: 38421,
	createdAt: '2026-04-30T19:45:22Z',
	metadata: {},
	expiresAt: '2026-04-30T20:00:22Z',
};

/**
 * Mock handler for renderPdf/renderPdfStream tests: routes `/v1/render`
 * to a descriptor with a presigned URL pointing back at this same server,
 * and routes `/presigned/*` to a stub PDF response.
 */
function setRenderAndPdfHandler(descriptorOverrides: Record<string, unknown> = {}) {
	setMockHandler((req, res) => {
		if (req.url === '/v1/render') {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({
					...sampleDescriptor,
					...descriptorOverrides,
					presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
				}),
			);
			return;
		}
		res.writeHead(200, { 'Content-Type': 'application/pdf' });
		res.end(Buffer.from('%PDF-1.4 stub'));
	});
}

describe('renderPdf', () => {
	it('POSTs to /v1/render then downloads the PDF, returning Uint8Array', async () => {
		setRenderAndPdfHandler();
		const pdf = await renderPdf(buildCtx(), {
			project: 'billing',
			template: 'invoice',
			data: {},
		});
		expect(pdf).toBeInstanceOf(Uint8Array);
		expect(new TextDecoder().decode(pdf.subarray(0, 4))).toBe('%PDF');
		// renderRequestBody captured the /v1/render call (the LAST request is
		// the presigned-URL fetch — see lastRequest.path below):
		expect(renderRequestBody).toBeDefined();
		expect(lastRequest.path).toBe('/presigned/x.pdf');
	});

	it('forwards metadata in the /v1/render request body', async () => {
		setRenderAndPdfHandler({ metadata: { customerId: 'cust_1' } });
		await renderPdf(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			metadata: { customerId: 'cust_1', invoiceNumber: 42, paid: true },
		});
		const body = JSON.parse(renderRequestBody!);
		expect(body.metadata).toEqual({ customerId: 'cust_1', invoiceNumber: 42, paid: true });
	});

	it('omits metadata from the /v1/render body when not provided', async () => {
		setRenderAndPdfHandler();
		await renderPdf(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		const body = JSON.parse(renderRequestBody!);
		expect('metadata' in body).toBe(false);
	});

	it('strips signal and idempotencyKey from /v1/render body', async () => {
		setRenderAndPdfHandler();
		const controller = new AbortController();
		await renderPdf(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			signal: controller.signal,
			idempotencyKey: 'custom-key',
		});
		const body = JSON.parse(renderRequestBody!);
		expect('signal' in body).toBe(false);
		expect('idempotencyKey' in body).toBe(false);
		// NOTE: We cannot directly inspect the headers on the /v1/render request
		// here because lastRequest gets overwritten by the second (presigned-URL)
		// fetch. The buildCtx() fake forwards idempotencyKey to the
		// 'idempotency-key' header unconditionally, so successful completion
		// implies the header was set. A dedicated capture would require a
		// per-route headers map; the body-strip coverage is the load-bearing
		// assertion for this test.
	});

	it('passes project + template + data through to /v1/render', async () => {
		setRenderAndPdfHandler();
		await renderPdf(buildCtx(), {
			project: 'billing',
			template: 'invoice',
			data: { amount: 100 },
		});
		const body = JSON.parse(renderRequestBody!);
		expect(body).toEqual({ project: 'billing', template: 'invoice', data: { amount: 100 } });
	});

	it('throws PoliPageError DOWNLOAD_FAILED when presigned URL fetch returns non-2xx', async () => {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						presignedPdfUrl: `${baseUrl}/presigned/expired.pdf`,
					}),
				);
				return;
			}
			res.writeHead(403, { 'Content-Type': 'text/plain' });
			res.end('Forbidden');
		});
		await expect(
			renderPdf(buildCtx(), {
				project: 'p',
				template: 't',
				data: {},
			}),
		).rejects.toMatchObject({
			name: 'PoliPageError',
			code: 'DOWNLOAD_FAILED',
			status: 403,
			message: 'Failed to download PDF: HTTP 403',
		});
	});

	it('throws DOWNLOAD_FAILED without a status when the download connection drops', async () => {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						presignedPdfUrl: `${baseUrl}/presigned/drop.pdf`,
					}),
				);
				return;
			}
			req.socket.destroy();
		});
		const err: unknown = await renderPdf(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		}).catch((e: unknown) => e);
		expect(err).toMatchObject({
			name: 'PoliPageError',
			code: 'DOWNLOAD_FAILED',
			message: 'Failed to download PDF: network error',
		});
		expect((err as { status?: number }).status).toBeUndefined();
	});

	it('throws aborted when the signal aborts the download', async () => {
		const controller = new AbortController();
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						presignedPdfUrl: `${baseUrl}/presigned/slow.pdf`,
					}),
				);
				return;
			}
			// Never answer the download; the caller cancels.
			controller.abort();
		});
		await expect(
			renderPdf(buildCtx(), {
				project: 'p',
				template: 't',
				data: {},
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ name: 'PoliPageError', code: 'aborted' });
	});
});

/**
 * A render answered with a descriptor whose download sends the headers and the
 * first bytes of the PDF, then calls `midBody` instead of finishing the body.
 */
function setPartialDownloadHandler(midBody: (req: IncomingMessage) => void) {
	setMockHandler((req, res) => {
		if (req.url === '/v1/render') {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/partial.pdf` }),
			);
			return;
		}
		res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': '100000' });
		res.write('%PDF-1.4 partial');
		setTimeout(() => midBody(req), 50);
	});
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<void> {
	const reader = stream.getReader();
	while (!(await reader.read()).done) {
		/* drain */
	}
}

describe('download body failures', () => {
	const input = { project: 'p', template: 't', data: {} };

	it('render.pdf throws aborted when the signal aborts after the download headers', async () => {
		const controller = new AbortController();
		setPartialDownloadHandler(() => controller.abort());
		const err: unknown = await renderPdf(buildCtx(), {
			...input,
			signal: controller.signal,
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PoliPageError);
		expect(err).toMatchObject({ code: 'aborted', message: 'Request was aborted' });
		expect((err as PoliPageError).cause).toBeDefined();
	});

	it('render.pdf throws DOWNLOAD_FAILED when the connection drops mid-body', async () => {
		setPartialDownloadHandler((req) => req.socket.destroy());
		const err: unknown = await renderPdf(buildCtx(), input).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PoliPageError);
		expect(err).toMatchObject({
			code: 'DOWNLOAD_FAILED',
			message: 'Failed to download PDF: network error',
		});
		expect((err as PoliPageError).status).toBeUndefined();
		expect((err as PoliPageError).cause).toBeDefined();
	});

	it('the render.pdfStream stream errors with aborted when the signal aborts mid-body', async () => {
		const controller = new AbortController();
		setPartialDownloadHandler(() => controller.abort());
		const stream = await renderPdfStream(buildCtx(), { ...input, signal: controller.signal });
		const err: unknown = await drain(stream).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PoliPageError);
		expect(err).toMatchObject({ code: 'aborted', message: 'Request was aborted' });
		expect((err as PoliPageError).cause).toBeDefined();
	});

	it('the render.pdfStream stream errors with DOWNLOAD_FAILED when the connection drops', async () => {
		setPartialDownloadHandler((req) => req.socket.destroy());
		const stream = await renderPdfStream(buildCtx(), input);
		const err: unknown = await drain(stream).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PoliPageError);
		expect(err).toMatchObject({
			code: 'DOWNLOAD_FAILED',
			message: 'Failed to download PDF: network error',
		});
		expect((err as PoliPageError).status).toBeUndefined();
		expect((err as PoliPageError).cause).toBeDefined();
	});
});

describe('renderPdfStream', () => {
	it('returns a ReadableStream of PDF bytes via the presigned URL', async () => {
		setRenderAndPdfHandler();
		const stream = await renderPdfStream(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		expect(stream).toBeInstanceOf(ReadableStream);
		const reader = stream.getReader();
		const { value } = await reader.read();
		expect(value).toBeInstanceOf(Uint8Array);
		expect(new TextDecoder().decode(value!.subarray(0, 4))).toBe('%PDF');
		reader.releaseLock();
	});

	it('throws DOWNLOAD_FAILED when the presigned URL fetch fails', async () => {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						presignedPdfUrl: `${baseUrl}/presigned/gone.pdf`,
					}),
				);
				return;
			}
			res.writeHead(410, { 'Content-Type': 'text/plain' });
			res.end('Gone');
		});
		await expect(
			renderPdfStream(buildCtx(), {
				project: 'p',
				template: 't',
				data: {},
			}),
		).rejects.toMatchObject({
			name: 'PoliPageError',
			code: 'DOWNLOAD_FAILED',
			status: 410,
			message: 'Failed to download PDF: HTTP 410',
		});
	});

	it('forwards metadata in the /v1/render request body', async () => {
		setRenderAndPdfHandler({ metadata: { trace: 'abc' } });
		const stream = await renderPdfStream(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			metadata: { trace: 'abc' },
		});
		// Drain so the connection completes cleanly:
		const reader = stream.getReader();
		while (!(await reader.read()).done) {
			/* drain */
		}
		expect(JSON.parse(renderRequestBody!).metadata).toEqual({ trace: 'abc' });
	});
});

describe('renderDocument', () => {
	function setDescriptorHandler(descriptor: object) {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify(descriptor));
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/pdf' });
			res.end(Buffer.from('%PDF-1.4 stub'));
		});
	}

	it('POSTs to /v1/render and returns a descriptor', async () => {
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		expect(lastRequest.path).toBe('/v1/render');
		expect(lastRequest.method).toBe('POST');
		expect(doc.documentId).toBe('doc_abc123');
		expect(doc.templateSlug).toBe('invoice');
		expect(doc.pageCount).toBe(2);
	});

	it('forwards metadata in the request body', async () => {
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
			metadata: { customerId: 'cust_1' },
		});
		await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			metadata: { customerId: 'cust_1' },
		});
		expect(JSON.parse(renderRequestBody!).metadata).toEqual({ customerId: 'cust_1' });
	});

	it('returns metadata: {} when server returns empty metadata', async () => {
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		expect(doc.metadata).toEqual({});
	});

	it.each<[string, Diagnostic[] | undefined]>([
		['a sent empty list', []],
		['a clipped element', [{ kind: 'clipped', message: 'Element is clipped', elementId: 'total' }]],
		['a missing asset', [{ kind: 'missing-asset', message: 'Asset not found', path: 'images/logo.png' }]],
		['a dropped font', [{ kind: 'dropped-font', message: 'Font dropped', path: 'fonts/brand.woff2' }]],
		['an ignored attribute', [{ kind: 'ignored-attribute', message: 'Attribute ignored' }]],
		['an ignored style', [{ kind: 'ignored-style', message: 'Style ignored' }]],
		['an unknown kind', [{ kind: 'some-future-kind', message: 'Something new' }]],
		['no field', undefined],
	])('returns diagnostics as the API sends them: %s', async (_case, diagnostics) => {
		// JSON.stringify drops an undefined value: the `no field` answer has no key.
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
			diagnostics,
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		expect(doc.diagnostics).toEqual(diagnostics);
		expect('diagnostics' in doc).toBe(diagnostics !== undefined);
	});

	it('attaches a downloadPdf method on the returned descriptor', async () => {
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		expect(typeof doc.downloadPdf).toBe('function');
	});

	it('downloadPdf fetches the presignedPdfUrl and returns a Uint8Array', async () => {
		setDescriptorHandler({
			...sampleDescriptor,
			presignedPdfUrl: `${baseUrl}/presigned/x.pdf`,
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		const pdf = await doc.downloadPdf();
		expect(pdf).toBeInstanceOf(Uint8Array);
		expect(new TextDecoder().decode(pdf.subarray(0, 4))).toBe('%PDF');
	});

	it('downloadPdf throws PoliPageError with code DOWNLOAD_FAILED on non-2xx', async () => {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						presignedPdfUrl: `${baseUrl}/presigned/expired.pdf`,
					}),
				);
				return;
			}
			res.writeHead(403, { 'Content-Type': 'text/plain' });
			res.end('Forbidden');
		});
		const doc = await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
		});
		await expect(doc.downloadPdf()).rejects.toMatchObject({
			name: 'PoliPageError',
			code: 'DOWNLOAD_FAILED',
			status: 403,
			message: 'Failed to download PDF: HTTP 403',
		});
	});

	it('sends the seven documented fields when all are set', async () => {
		setDescriptorHandler({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/x.pdf` });
		await renderDocument(buildCtx(), {
			project: 'billing',
			template: 'invoice',
			data: { n: 1 },
			metadata: { customerId: 'cust_1' },
			format: 'A5',
			orientation: 'landscape',
			locale: 'fr-FR',
		});
		expect(JSON.parse(renderRequestBody!)).toEqual({
			project: 'billing',
			template: 'invoice',
			data: { n: 1 },
			metadata: { customerId: 'cust_1' },
			format: 'A5',
			orientation: 'landscape',
			locale: 'fr-FR',
		});
	});

	it('never sends a key outside the seven documented fields, whatever the caller passes', async () => {
		setDescriptorHandler({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/x.pdf` });
		// A JavaScript caller is not held to the types.
		const untyped = {
			project: 'billing',
			template: 'invoice',
			data: {},
			version: '1.0.0',
			environment: 'live',
			watermark: false,
			idempotencyKey: 'k',
		} as unknown as Parameters<typeof renderDocument>[1];
		await renderDocument(buildCtx(), untyped);
		expect(JSON.parse(renderRequestBody!)).toEqual({
			project: 'billing',
			template: 'invoice',
			data: {},
		});
	});

	it('omits unset optional fields instead of sending null', async () => {
		setDescriptorHandler({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/x.pdf` });
		await renderDocument(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			metadata: undefined,
			format: undefined,
			orientation: undefined,
			locale: undefined,
		});
		expect(renderRequestBody).toBe('{"project":"p","template":"t","data":{}}');
	});

	it('throws PROJECT_REQUIRED_FOR_DOCUMENT and never calls ctx.post when project is empty', async () => {
		const postSpy = vi.fn<SdkContext['post']>();
		const ctx: SdkContext = {
			timeout: 5_000,
			json: vi.fn(),
			post: postSpy,
			get: vi.fn(),
			delete: vi.fn(),
		};
		await expect(
			renderDocument(ctx, { project: '', template: 'invoice', data: {} }),
		).rejects.toMatchObject({
			name: 'PoliPageError',
			code: 'PROJECT_REQUIRED_FOR_DOCUMENT',
			message: 'project is required',
			status: undefined,
		});
		expect(postSpy).not.toHaveBeenCalled();
	});
});

describe('renderPreview', () => {
	function setPreviewHandler(pageCount: string | undefined = '2') {
		setMockHandler((_req, res) => {
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				...(pageCount === undefined ? {} : { 'X-Document-Page-Count': pageCount }),
			});
			res.end('<div class="poli-page">Page 1</div>');
		});
	}

	it('POSTs the seven render fields to /v1/preview and returns { html, pageCount }', async () => {
		setPreviewHandler('2');
		const result = await renderPreview(buildCtx(), {
			project: 'billing',
			template: 'invoice',
			data: { n: 1 },
			metadata: { customerId: 'c1' },
			format: 'A4',
			orientation: 'portrait',
			locale: 'fr-FR',
		});
		expect(lastRequest.method).toBe('POST');
		expect(lastRequest.path).toBe('/v1/preview');
		expect(JSON.parse(lastRequest.body)).toEqual({
			project: 'billing',
			template: 'invoice',
			data: { n: 1 },
			metadata: { customerId: 'c1' },
			format: 'A4',
			orientation: 'portrait',
			locale: 'fr-FR',
		});
		expect(result).toEqual({ html: '<div class="poli-page">Page 1</div>', pageCount: 2 });
	});

	it('sends the caller idempotency key', async () => {
		setPreviewHandler();
		await renderPreview(buildCtx(), {
			project: 'p',
			template: 't',
			data: {},
			idempotencyKey: 'caller-key',
		});
		expect(lastRequest.headers['idempotency-key']).toBe('caller-key');
	});

	it('throws PROJECT_REQUIRED_FOR_DOCUMENT without sending a request when project is empty', async () => {
		setPreviewHandler();
		const before = lastRequest;
		await expect(
			renderPreview(buildCtx(), { project: '', template: 't', data: {} }),
		).rejects.toMatchObject({ code: 'PROJECT_REQUIRED_FOR_DOCUMENT', status: undefined });
		expect(lastRequest).toBe(before);
	});
});

describe('createRenderNamespace', () => {
	it('returns an object with exactly pdf, pdfStream, document, preview methods bound to ctx', () => {
		const ns = createRenderNamespace(buildCtx());
		expect(Object.keys(ns).sort()).toEqual(['document', 'pdf', 'pdfStream', 'preview']);
	});

	it('routes preview through /v1/preview', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/html', 'X-Document-Page-Count': '3' });
			res.end('<p>x</p>');
		});
		const ns = createRenderNamespace(buildCtx());
		const result = await ns.preview({ project: 'p', template: 't', data: {} });
		expect(lastRequest.path).toBe('/v1/preview');
		expect(result).toEqual({ html: '<p>x</p>', pageCount: 3 });
	});

	it('routes pdf through /v1/render then auto-downloads', async () => {
		setRenderAndPdfHandler();
		const ns = createRenderNamespace(buildCtx());
		const pdf = await ns.pdf({
			project: 'p',
			template: 't',
			data: {},
		});
		expect(pdf).toBeInstanceOf(Uint8Array);
		expect(renderRequestBody).toBeDefined();
	});

	it('throws PROJECT_REQUIRED_FOR_DOCUMENT via public client.render.document when project is empty', async () => {
		const client = new PoliPage({ apiKey: 'pp_sandbox_x', baseUrl });
		await expect(
			client.render.document({ project: '', template: 'invoice', data: {} }),
		).rejects.toMatchObject({
			name: 'PoliPageError',
			code: 'PROJECT_REQUIRED_FOR_DOCUMENT',
			status: undefined,
		});
		// Guard fires before the HTTP layer — the mock server must not have been hit.
		expect(renderRequestBody).toBeUndefined();
	});

	it('routes document through /v1/render (no auto-download)', async () => {
		setMockHandler((req, res) => {
			if (req.url === '/v1/render') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({
						...sampleDescriptor,
						documentId: 'doc_routing',
						presignedPdfUrl: 'http://example/x.pdf',
					}),
				);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		const ns = createRenderNamespace(buildCtx());
		const doc = await ns.document({
			project: 'p',
			template: 't',
			data: {},
		});
		expect(doc.documentId).toBe('doc_routing');
		expect(lastRequest.path).toBe('/v1/render');
	});
});
