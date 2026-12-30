import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import {
	documentsGet,
	documentsPreview,
	documentsThumbnails,
	documentsDelete,
	documentsProof,
	documentsVerify,
	documentsVerifyBytes,
	createDocumentsNamespace,
} from '../src/documents.js';
import { PoliPageError } from '../src/error.js';
import type { SdkContext } from '../src/render.js';
import { parseJsonAnswer } from '../src/internal/http.js';

let server: Server;
let baseUrl: string;
let lastRequest: { method: string; path: string; headers: Record<string, string>; body: string };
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
			mockHandler(req, res);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, () => resolve()));
	const addr = server.address();
	if (typeof addr === 'object' && addr) baseUrl = `http://localhost:${addr.port}`;
});

afterEach(() => {
	mockHandler = defaultHandler;
});

afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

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

describe('documentsGet', () => {
	it('GETs /v1/documents/:id and returns a descriptor', async () => {
		setMockHandler((req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({
					...sampleDescriptor,
					presignedPdfUrl: `${baseUrl}/presigned/doc_abc123.pdf`,
				}),
			);
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(lastRequest.method).toBe('GET');
		expect(lastRequest.path).toBe('/v1/documents/doc_abc123');
		expect(doc.documentId).toBe('doc_abc123');
		expect(doc.templateSlug).toBe('invoice');
	});

	it('sends no request body', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: 'http://x' }));
		});
		await documentsGet(buildCtx(), 'doc_abc123');
		expect(lastRequest.body).toBe('');
	});

	it('returns any environment name unchanged', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({ ...sampleDescriptor, environment: 'staging', presignedPdfUrl: 'http://x' }),
			);
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc.environment).toBe('staging');
	});

	it('attaches a downloadPdf method on the returned descriptor', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/x.pdf` }),
			);
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(typeof doc.downloadPdf).toBe('function');
	});

	it('reads a null sha256', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, sha256: null, presignedPdfUrl: 'http://x' }));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc.sha256).toBeNull();
	});

	it('reads a descriptor with no sha256 key (an API older than 0.19) with a null sha256', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: 'http://x' }));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc).toHaveProperty('sha256', null);
	});

	it('returns the sha256 the API sends', async () => {
		const sha256 = '93e31154c364805a3ef8c904bc257f5ef77600c31b67d392704cd6e1e9cd0657';
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, sha256, presignedPdfUrl: 'http://x' }));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc.sha256).toBe(sha256);
	});

	it.each([
		{ deleteAfter: '2026-12-27T10:00:00.000Z', storage: 'ephemeral' },
		{ deleteAfter: null, storage: 'permanent' },
		{ deleteAfter: null, storage: 'archival' },
	])('returns deleteAfter $deleteAfter and storage $storage as sent', async (fields) => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, ...fields, presignedPdfUrl: 'http://x' }));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc.deleteAfter).toBe(fields.deleteAfter);
		expect(doc.storage).toBe(fields.storage);
	});

	it('reads a descriptor with no deleteAfter or storage key (an API older than 0.26) with nulls', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: 'http://x' }));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		expect(doc).toHaveProperty('deleteAfter', null);
		expect(doc).toHaveProperty('storage', null);
	});

	it('downloadPdf fetches the fresh presignedPdfUrl', async () => {
		setMockHandler((req, res) => {
			if (req.url?.startsWith('/v1/documents/')) {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(
					JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: `${baseUrl}/presigned/fresh.pdf` }),
				);
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/pdf' });
			res.end(Buffer.from('%PDF-1.4 fresh'));
		});
		const doc = await documentsGet(buildCtx(), 'doc_abc123');
		const pdf = await doc.downloadPdf();
		expect(new TextDecoder().decode(pdf.subarray(0, 4))).toBe('%PDF');
	});
});

describe('documentsPreview', () => {
	it('GETs /v1/documents/:id/preview and assembles { html, pageCount } from text/html body + X-Document-Page-Count header', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				'X-Document-Page-Count': '4',
			});
			res.end('<p>stored preview</p>');
		});
		const result = await documentsPreview(buildCtx(), 'doc_abc123');
		expect(lastRequest.method).toBe('GET');
		expect(lastRequest.path).toBe('/v1/documents/doc_abc123/preview');
		expect(result.html).toBe('<p>stored preview</p>');
		expect(result.pageCount).toBe(4);
	});

	it('defaults pageCount to 0 when the X-Document-Page-Count header is absent', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
			res.end('<p>x</p>');
		});
		const result = await documentsPreview(buildCtx(), 'doc_abc123');
		expect(result.pageCount).toBe(0);
	});

	it('sends no request body', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				'X-Document-Page-Count': '1',
			});
			res.end('<p>x</p>');
		});
		await documentsPreview(buildCtx(), 'doc_abc123');
		expect(lastRequest.body).toBe('');
	});

	it('encodes special characters in the document ID', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, {
				'Content-Type': 'text/html; charset=utf-8',
				'X-Document-Page-Count': '1',
			});
			res.end('<p>x</p>');
		});
		await documentsPreview(buildCtx(), 'doc/with/slashes');
		expect(lastRequest.path).toBe('/v1/documents/doc%2Fwith%2Fslashes/preview');
	});
});

describe('documentsThumbnails', () => {
	const sampleThumbnail = {
		page: 1,
		width: 840,
		height: 1188,
		contentType: 'image/png',
		data: 'iVBORw0KGgoAAAANSU=',
	};

	it('POSTs /v1/documents/:id/thumbnails with options wrapped in { thumbnails: ... }', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [sampleThumbnail] }));
		});
		await documentsThumbnails(buildCtx(), 'doc_abc123', { shortSide: 840, format: 'png' });
		expect(lastRequest.method).toBe('POST');
		expect(lastRequest.path).toBe('/v1/documents/doc_abc123/thumbnails');
		const body = JSON.parse(lastRequest.body);
		expect(body).toEqual({ thumbnails: { shortSide: 840, format: 'png' } });
	});

	it('forwards all options inside the thumbnails wrap', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [] }));
		});
		await documentsThumbnails(buildCtx(), 'doc_abc123', {
			shortSide: 320,
			format: 'jpeg',
			quality: 85,
			pages: [1, 2, 3],
		});
		const body = JSON.parse(lastRequest.body);
		expect(body.thumbnails).toEqual({
			shortSide: 320,
			format: 'jpeg',
			quality: 85,
			pages: [1, 2, 3],
		});
	});

	it('sends {} when called with no options', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [sampleThumbnail] }));
		});
		const thumbs = await documentsThumbnails(buildCtx(), 'doc_abc123');
		expect(lastRequest.body).toBe('{}');
		expect(thumbs).toHaveLength(1);
	});

	it('sends {} when no option is set', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [] }));
		});
		await documentsThumbnails(buildCtx(), 'doc_abc123', {});
		expect(lastRequest.body).toBe('{}');
		await documentsThumbnails(buildCtx(), 'doc_abc123', { shortSide: undefined, format: undefined });
		expect(lastRequest.body).toBe('{}');
	});

	it('sends a single option on its own (webp format)', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [] }));
		});
		await documentsThumbnails(buildCtx(), 'doc_abc123', { format: 'webp' });
		expect(JSON.parse(lastRequest.body)).toEqual({ thumbnails: { format: 'webp' } });
	});

	it('forwards out-of-range values unchanged (the API validates them)', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [] }));
		});
		await documentsThumbnails(buildCtx(), 'doc_abc123', { shortSide: 5000, quality: 0 });
		expect(JSON.parse(lastRequest.body)).toEqual({ thumbnails: { shortSide: 5000, quality: 0 } });
	});

	it('unwraps the server { thumbnails: [...] } envelope and returns Thumbnail[]', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [sampleThumbnail, { ...sampleThumbnail, page: 2 }] }));
		});
		const thumbs = await documentsThumbnails(buildCtx(), 'doc_abc123', { shortSide: 840 });
		expect(thumbs).toHaveLength(2);
		expect(thumbs[0]?.page).toBe(1);
		expect(thumbs[1]?.page).toBe(2);
		expect(thumbs[0]?.contentType).toBe('image/png');
	});

	it('encodes special characters in the document ID', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ thumbnails: [] }));
		});
		await documentsThumbnails(buildCtx(), 'doc/with/slashes', { shortSide: 100 });
		expect(lastRequest.path).toBe('/v1/documents/doc%2Fwith%2Fslashes/thumbnails');
	});
});

describe('documentsDelete', () => {
	it('DELETEs /v1/documents/:id', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(204);
			res.end();
		});
		await documentsDelete(buildCtx(), 'doc_abc123');
		expect(lastRequest.method).toBe('DELETE');
		expect(lastRequest.path).toBe('/v1/documents/doc_abc123');
	});

	it('sends no request body', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(204);
			res.end();
		});
		await documentsDelete(buildCtx(), 'doc_abc123');
		expect(lastRequest.body).toBe('');
	});

	it('returns void', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(204);
			res.end();
		});
		const result = await documentsDelete(buildCtx(), 'doc_abc123');
		expect(result).toBeUndefined();
	});

	it('resolves on a repeated delete (the API answers 204 again)', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(204);
			res.end();
		});
		await documentsDelete(buildCtx(), 'doc_abc123');
		await expect(documentsDelete(buildCtx(), 'doc_abc123')).resolves.toBeUndefined();
	});

	it('encodes special characters in the document ID', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(204);
			res.end();
		});
		await documentsDelete(buildCtx(), 'doc/with/slashes');
		expect(lastRequest.path).toBe('/v1/documents/doc%2Fwith%2Fslashes');
	});
});

/** SHA-256 of the three ASCII bytes `abc`. */
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
/** SHA-256 of zero bytes. */
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const sampleMatch = {
	documentId: 'doc_abc123',
	projectSlug: 'billing',
	templateSlug: 'invoice',
	environment: 'sandbox',
	createdAt: '2026-04-30T19:45:22Z',
	state: 'available',
};

describe('documentsProof', () => {
	it('GETs /v1/documents/:id/proof and returns { proof, jws } as sent', async () => {
		const answer = {
			proof: { iss: 'https://api.poli.page', iat: 1796380000, type: 'poli-page.document-proof', version: 1 },
			jws: 'eyJhbGciOiJFUzI1NiJ9.e30.c2ln',
		};
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify(answer));
		});
		const result = await documentsProof(buildCtx(), 'doc/with/slashes');
		expect(lastRequest.method).toBe('GET');
		expect(lastRequest.path).toBe('/v1/documents/doc%2Fwith%2Fslashes/proof');
		expect(lastRequest.body).toBe('');
		expect(result).toEqual(answer);
	});

	it('raises invalid_response on a 200 whose body is not JSON', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end('not json');
		});
		const err: unknown = await documentsProof(buildCtx(), 'doc_abc123').catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PoliPageError);
		expect((err as PoliPageError).code).toBe('invalid_response');
		expect((err as PoliPageError).status).toBe(200);
		expect((err as PoliPageError).message).toBe('Invalid response: HTTP 200 body is not JSON');
	});
});

describe('documentsVerify', () => {
	it('POSTs { sha256 } to /v1/integrity/verify and returns { matches }', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ matches: [sampleMatch] }));
		});
		const result = await documentsVerify(buildCtx(), ABC_SHA256);
		expect(lastRequest.method).toBe('POST');
		expect(lastRequest.path).toBe('/v1/integrity/verify');
		expect(lastRequest.body).toBe(`{"sha256":"${ABC_SHA256}"}`);
		expect(result).toEqual({ matches: [sampleMatch] });
	});

	it('sends the hash as given, without validating it', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ matches: [] }));
		});
		await documentsVerify(buildCtx(), 'ABC');
		expect(lastRequest.body).toBe('{"sha256":"ABC"}');
	});
});

describe('documentsVerifyBytes', () => {
	function answerNoMatch() {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ matches: [] }));
		});
	}

	it('sends the SHA-256 of the bytes `abc`', async () => {
		answerNoMatch();
		await documentsVerifyBytes(buildCtx(), new TextEncoder().encode('abc'));
		expect(lastRequest.method).toBe('POST');
		expect(lastRequest.path).toBe('/v1/integrity/verify');
		expect(lastRequest.body).toBe(`{"sha256":"${ABC_SHA256}"}`);
	});

	it('sends the SHA-256 of zero bytes', async () => {
		answerNoMatch();
		await documentsVerifyBytes(buildCtx(), new Uint8Array(0));
		expect(lastRequest.body).toBe(`{"sha256":"${EMPTY_SHA256}"}`);
	});

	it('accepts an ArrayBuffer', async () => {
		answerNoMatch();
		await documentsVerifyBytes(buildCtx(), new TextEncoder().encode('abc').buffer);
		expect(lastRequest.body).toBe(`{"sha256":"${ABC_SHA256}"}`);
	});

	it('hashes only the view of a Uint8Array, not its whole buffer', async () => {
		answerNoMatch();
		const view = new TextEncoder().encode('xabcx').subarray(1, 4);
		await documentsVerifyBytes(buildCtx(), view);
		expect(lastRequest.body).toBe(`{"sha256":"${ABC_SHA256}"}`);
	});

	it('hashes a Uint8Array over a SharedArrayBuffer, which WebCrypto refuses as is', async () => {
		answerNoMatch();
		const view = new Uint8Array(new SharedArrayBuffer(3));
		view.set(new TextEncoder().encode('abc'));
		await documentsVerifyBytes(buildCtx(), view);
		expect(lastRequest.body).toBe(`{"sha256":"${ABC_SHA256}"}`);
	});

	it('returns the matches of verify', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ matches: [sampleMatch] }));
		});
		const result = await documentsVerifyBytes(buildCtx(), new TextEncoder().encode('abc'));
		expect(result).toEqual({ matches: [sampleMatch] });
	});
});

describe('createDocumentsNamespace', () => {
	it('returns an object with every documents method', () => {
		const ns = createDocumentsNamespace(buildCtx());
		expect(typeof ns.get).toBe('function');
		expect(typeof ns.preview).toBe('function');
		expect(typeof ns.thumbnails).toBe('function');
		expect(typeof ns.delete).toBe('function');
		expect(typeof ns.proof).toBe('function');
		expect(typeof ns.verify).toBe('function');
		expect(typeof ns.verifyBytes).toBe('function');
	});

	it('routes get through ctx.get to the right path', async () => {
		setMockHandler((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(
				JSON.stringify({ ...sampleDescriptor, presignedPdfUrl: 'http://example/x.pdf' }),
			);
		});
		const ns = createDocumentsNamespace(buildCtx());
		const doc = await ns.get('doc_routing');
		expect(lastRequest.method).toBe('GET');
		expect(lastRequest.path).toBe('/v1/documents/doc_routing');
		expect(doc.documentId).toBe('doc_abc123');
	});
});
