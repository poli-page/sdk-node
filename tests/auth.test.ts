import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { authWhoami, createAuthNamespace } from '../src/auth.js';
import type { SdkContext } from '../src/render.js';
import { parseJsonAnswer } from '../src/internal/http.js';
import { PoliPage } from '../src/index.js';

let server: Server;
let baseUrl: string;
let lastRequest: { method: string; path: string; body: string } | undefined;
let mockHandler: (req: IncomingMessage, res: ServerResponse) => void;

const identity = {
	auth: {
		mode: 'api-key',
		keyType: 'standard',
		environment: 'sandbox',
		role: null,
		expiresAt: null,
		projects: null,
		serviceAccount: null,
	},
	user: null,
	key: {
		id: 'key_1',
		name: 'Billing service',
		prefix: 'pp_sandbox_',
		preview: 'pp_sandbox_3f9a...d7e8',
		createdAt: '2026-09-29T10:00:00.000Z',
		lastUsedAt: null,
	},
	org: { id: 'org_1', slug: 'acme', name: 'Acme', tier: 'pro', lifecycleStatus: 'active' },
};

function answerIdentity(_req: IncomingMessage, res: ServerResponse) {
	res.writeHead(200, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(identity));
}

beforeAll(async () => {
	server = createServer((req, res) => {
		let body = '';
		req.on('data', (chunk) => (body += chunk));
		req.on('end', () => {
			lastRequest = { method: req.method ?? '', path: req.url ?? '', body };
			mockHandler(req, res);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, () => resolve()));
	const addr = server.address();
	if (typeof addr === 'object' && addr) baseUrl = `http://localhost:${addr.port}`;
});

afterEach(() => {
	lastRequest = undefined;
});

afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

function buildCtx(): SdkContext {
	const unused = () => Promise.reject(new Error('not used by auth'));
	return {
		timeout: 5_000,
		json: parseJsonAnswer,
		get: (path, signal) => fetch(`${baseUrl}${path}`, { method: 'GET', signal }),
		post: unused,
		delete: unused,
	};
}

describe('authWhoami', () => {
	it('GETs /v1/me with no body and returns the identity as the API sends it', async () => {
		mockHandler = answerIdentity;
		const result = await authWhoami(buildCtx());
		expect(lastRequest).toEqual({ method: 'GET', path: '/v1/me', body: '' });
		expect(result).toEqual(identity);
	});

	it('cancels the call with the signal', async () => {
		mockHandler = answerIdentity;
		await expect(authWhoami(buildCtx(), { signal: AbortSignal.abort() })).rejects.toThrow();
		expect(lastRequest).toBeUndefined();
	});
});

describe('createAuthNamespace', () => {
	it('exposes exactly whoami, routed through ctx.get', async () => {
		mockHandler = answerIdentity;
		const ns = createAuthNamespace(buildCtx());
		expect(Object.keys(ns)).toEqual(['whoami']);
		expect(await ns.whoami()).toEqual(identity);
		expect(lastRequest?.path).toBe('/v1/me');
	});
});

describe('client.auth.whoami', () => {
	it.each([
		[400, 'MISSING_ORG_CONTEXT'],
		[401, 'SESSION_EXPIRED'],
		[401, 'ACCOUNT_DELETION_SCHEDULED'],
		[403, 'MFA_ENROLMENT_REQUIRED'],
		[403, 'NOT_A_MEMBER'],
		[426, 'CLIENT_VERSION_UNSUPPORTED'],
	])('raises %i %s after a single attempt', async (status, code) => {
		let attempts = 0;
		mockHandler = (_req, res) => {
			attempts++;
			res.writeHead(status, { 'Content-Type': 'application/json', 'x-request-id': 'req_me' });
			res.end(JSON.stringify({ error: code, detail: `Synthetic ${code}`, requestId: 'req_me' }));
		};
		const client = new PoliPage({ apiKey: 'pp_sandbox_abc', baseUrl, maxRetries: 3 });
		await expect(client.auth.whoami()).rejects.toMatchObject({
			name: 'PoliPageError',
			code,
			status,
			requestId: 'req_me',
			message: `Synthetic ${code}`,
		});
		expect(attempts).toBe(1);
	});
});
