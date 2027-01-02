/**
 * Conformance with the Poli Page API contract (https://github.com/poli-page/api-contract).
 *
 * CI copies the pinned `contract.json` with the `poli-page/api-contract` action and sets
 * `POLI_CONTRACT` to its path. Every `kind: 'sdk'` case runs against a local HTTP server that
 * answers the case's `responses` in order and records each request; the test then compares the
 * recorded requests, the `onRequest` / `onRetry` events and the normalized result with the
 * case's `expect`. Timing is checked as lower bounds, measured on the server.
 *
 * Every case must pass: the last test compares the ids that passed with the contract's `sdk`
 * cases, so a case that was skipped or left out fails the run.
 *
 * The census of the same pinned commit (`helpers/census.ts`) then checks that the SDK's public
 * methods, params and error codes, as `surface.map` names them, are exactly the contract's, and
 * its docs check that the reference, generated here from the contract, and the README cover them.
 *
 * Locally: `POLI_CONTRACT=/path/to/contract.json npm test`. A missing contract is an error.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import {
	PoliPage,
	PoliPageError,
	type DocumentProofResult,
	type Identity,
	type RenderInput,
	type VerifyResult,
} from '../src/index.js';
import { installCensus, type Census } from './helpers/census.js';
import { envWithout } from './helpers/env.js';

// ---------------------------------------------------------------------------
// Contract format 6 (README of poli-page/api-contract)
// ---------------------------------------------------------------------------

const KNOWN_FORMAT_VERSION = 6;

/** The client's key when a case sets no `apiKey`. */
const TEST_API_KEY = 'pp_sandbox_00000000000000000000000000000000';

/** Every case is given this long; the slowest (two 1 s Retry-After waits) takes about 2 s. */
const CASE_TIMEOUT_MS = 20_000;

interface ClientOptions {
	maxRetries: number;
	retryDelayMs: number;
	timeoutMs: number;
}

interface SdkCall {
	method: string;
	args: readonly unknown[];
	cancelAfterMs?: number;
}

interface MockResponse {
	status: number;
	headers?: Readonly<Record<string, string>>;
	json?: unknown;
	text?: string;
	base64?: string;
}

interface MockFault {
	fault: 'drop' | 'hang';
}

type MockStep = MockResponse | MockFault;

interface ExpectedRequest {
	method: string;
	path: string;
	auth: 'bearer' | 'none';
	idempotencyKey: 'stable' | 'absent';
	/** Header name, in any case, to the regular expression its value matches (format 6). */
	headers?: Readonly<Record<string, string>>;
	json?: unknown;
	minGapMsBefore?: number;
}

type Delay = number | { min: number; max: number };

type ExpectedEvent =
	| { type: 'request'; attempt: number }
	| { type: 'retry'; attempt: number; delayMs: Delay };

interface NormalizedError {
	code: string;
	status: number | null;
	message: string;
	requestId: string | null;
	retryable: boolean;
	isAuthError: boolean;
	isRateLimitError: boolean;
	isValidationError: boolean;
	isNetworkError: boolean;
}

type NormalizedResult = { ok: true; value: unknown } | { ok: false; error: NormalizedError };

interface SdkCase {
	kind: 'sdk';
	id: string;
	title: string;
	requires?: string;
	apiKey?: string;
	/** Absent: the client is built without any, so its defaults apply (format 6). */
	options?: ClientOptions;
	call: SdkCall;
	responses: readonly MockStep[];
	expect: {
		requests: readonly ExpectedRequest[];
		events: readonly ExpectedEvent[];
		result: NormalizedResult;
		/** Lower bound on the whole call, on the harness's monotonic clock (format 2). */
		minCallMs?: number;
	};
	stopAfterRetryEvents?: number;
}

interface ContractCase {
	kind: string;
	id: string;
}

interface Policy {
	cancellationSdks: readonly string[];
	normalizations: readonly string[];
}

interface Contract {
	formatVersion: number;
	policy: Policy;
	cases: readonly ContractCase[];
}

function isSdkCase(c: ContractCase): c is SdkCase {
	return c.kind === 'sdk';
}

function loadContract(path: string): Contract {
	const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
	if (typeof parsed !== 'object' || parsed === null || !('formatVersion' in parsed)) {
		throw new Error(`${path} is not a contract.json: it has no formatVersion`);
	}
	if (parsed.formatVersion !== KNOWN_FORMAT_VERSION) {
		throw new Error(
			`contract.json formatVersion ${String(parsed.formatVersion)} is not supported ` +
				`(this test reads format ${KNOWN_FORMAT_VERSION}): update tests/contract.test.ts`,
		);
	}
	return parsed as Contract;
}

// ---------------------------------------------------------------------------
// Normalizations (policy.normalizations): the only rewrites applied to a native result
// ---------------------------------------------------------------------------

/** The normalization ids this file applies; each must be listed in the contract's policy. */
const NORMALIZATIONS_USED = [
	'N-STATUS-NULL',
	'N-REQID-NULL',
	'N-BYTES',
	'N-DELETE-NULL',
	'N-THUMBS-ARRAY',
	'N-PREVIEW',
	'N-IDENTITY',
	'N-DESCRIPTOR',
	'N-PROOF',
	'N-VERIFY',
	'N-DURATION-MS',
] as const;

/** sdk-specification.md §7.1: the descriptor fields (N-DESCRIPTOR). */
const DESCRIPTOR_FIELDS = [
	'documentId',
	'organizationId',
	'projectId',
	'projectSlug',
	'templateId',
	'templateSlug',
	'environment',
	'apiKeyId',
	'format',
	'orientation',
	'locale',
	'pageCount',
	'sizeBytes',
	'sha256',
	'createdAt',
	'metadata',
	'presignedPdfUrl',
	'expiresAt',
	'deleteAfter',
	'storage',
	'diagnostics',
] as const;

/** The fields of `source` listed in `fields`, in that order; other fields are dropped. */
function pick(source: object, fields: readonly string[]): Record<string, unknown> {
	const record = source as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	for (const field of fields) {
		if (field in record) out[field] = record[field];
	}
	return out;
}

/** N-DESCRIPTOR: a `null` storage is left out, and a `null` deleteAfter with it. */
function descriptor(value: object): Record<string, unknown> {
	const out = pick(value, DESCRIPTOR_FIELDS);
	if (out.storage === null) {
		delete out.storage;
		if (out.deleteAfter === null) delete out.deleteAfter;
	}
	return out;
}

/** sdk-specification.md §7.7: the fields of a proof and of its two nested objects (N-PROOF). */
const PROOF_FIELDS = ['iss', 'iat', 'type', 'version', 'document', 'hashes', 'engineVersion'];
const PROOF_DOCUMENT_FIELDS = [
	'id',
	'organizationId',
	'projectId',
	'projectSlug',
	'templateSlug',
	'environment',
	'createdAt',
	'pageCount',
	'sizeBytes',
	'format',
	'state',
];
const PROOF_HASHES_FIELDS = ['pdfSha256', 'dataSha256', 'bundleHash'];

/** N-PROOF. */
function proofResult({ proof, jws }: DocumentProofResult): unknown {
	return {
		proof: {
			...pick(proof, PROOF_FIELDS),
			document: pick(proof.document, PROOF_DOCUMENT_FIELDS),
			hashes: pick(proof.hashes, PROOF_HASHES_FIELDS),
		},
		jws,
	};
}

/** sdk-specification.md §7.8: the fields of a match (N-VERIFY). */
const MATCH_FIELDS = ['documentId', 'projectSlug', 'templateSlug', 'environment', 'createdAt', 'state'];

/** N-VERIFY. */
function verifyResult({ matches }: VerifyResult): unknown {
	return { matches: matches.map((match) => pick(match, MATCH_FIELDS)) };
}

/** sdk-specification.md §7.9: the fields of an identity (N-IDENTITY). */
const IDENTITY_FIELDS = ['auth', 'key', 'org'];

/** N-IDENTITY. */
function identityResult(identity: Identity): unknown {
	return pick(identity, IDENTITY_FIELDS);
}

/** N-BYTES. */
function bytes(data: Uint8Array): { sha256: string; length: number } {
	return { sha256: createHash('sha256').update(data).digest('hex'), length: data.length };
}

/** N-STATUS-NULL, N-REQID-NULL; anything that is not a PoliPageError shows up in the diff. */
function normalizeError(err: unknown): NormalizedError {
	if (err instanceof PoliPageError) {
		return {
			code: err.code,
			status: err.status ?? null,
			message: err.message,
			requestId: err.requestId ?? null,
			retryable: err.isRetryable(),
			isAuthError: err.isAuthError(),
			isRateLimitError: err.isRateLimitError(),
			isValidationError: err.isValidationError(),
			isNetworkError: err.isNetworkError(),
		};
	}
	return {
		code: 'not a PoliPageError',
		status: null,
		message: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
		requestId: null,
		retryable: false,
		isAuthError: false,
		isRateLimitError: false,
		isValidationError: false,
		isNetworkError: false,
	};
}

// ---------------------------------------------------------------------------
// Placeholders: {{mock}}, {{httpDate+N}}
// ---------------------------------------------------------------------------

function substitute(value: unknown, mock: string): unknown {
	if (typeof value === 'string') {
		return value.replace(/\{\{([^}]*)\}\}/g, (_match, name: string) => {
			if (name === 'mock') return mock;
			const date = /^httpDate\+(\d+)$/.exec(name);
			if (date) {
				// An HTTP-date has whole seconds: round to the nearest one.
				const at = Date.now() + Number(date[1]) * 1000;
				return new Date(Math.round(at / 1000) * 1000).toUTCString();
			}
			throw new Error(`Unknown contract placeholder {{${name}}}`);
		});
	}
	if (Array.isArray(value)) return value.map((item) => substitute(item, mock));
	if (typeof value === 'object' && value !== null) {
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, substitute(item, mock)]),
		);
	}
	return value;
}

// ---------------------------------------------------------------------------
// Mock server
// ---------------------------------------------------------------------------

interface RecordedRequest {
	method: string;
	path: string;
	headers: IncomingMessage['headers'];
	body: string;
	/** performance.now() when the request reached the server. */
	at: number;
}

interface MockServer {
	origin: string;
	requests: RecordedRequest[];
	close(): Promise<void>;
}

function answer(res: ServerResponse, step: MockResponse, origin: string): void {
	const headers = substitute(step.headers ?? {}, origin) as Record<string, string>;
	const hasHeader = (name: string) =>
		Object.keys(headers).some((key) => key.toLowerCase() === name);
	let body: string | Buffer | undefined;
	if (step.json !== undefined) {
		body = JSON.stringify(substitute(step.json, origin));
		if (!hasHeader('content-type')) headers['content-type'] = 'application/json';
	} else if (step.text !== undefined) {
		body = step.text;
	} else if (step.base64 !== undefined) {
		body = Buffer.from(step.base64, 'base64');
	}
	res.writeHead(step.status, headers);
	res.end(body);
}

async function startMockServer(steps: readonly MockStep[]): Promise<MockServer> {
	const requests: RecordedRequest[] = [];
	let origin = '';
	const server = createServer((req, res) => {
		const at = performance.now();
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			requests.push({
				method: req.method ?? '',
				path: req.url ?? '',
				headers: req.headers,
				body: Buffer.concat(chunks).toString('utf8'),
				at,
			});
			const step = steps[requests.length - 1];
			if (step === undefined) {
				// More requests than the case has answers: make it visible in the diff.
				answer(res, { status: 599, json: { error: 'MOCK_EXHAUSTED' } }, origin);
			} else if ('fault' in step) {
				if (step.fault === 'drop') req.socket.destroy();
				// 'hang': never answer.
			} else {
				answer(res, step, origin);
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	origin = `http://127.0.0.1:${port}`;
	return {
		origin,
		requests,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

// ---------------------------------------------------------------------------
// Calling the SDK
// ---------------------------------------------------------------------------

function stringArg(args: readonly unknown[], index: number): string {
	const value = args[index];
	if (typeof value !== 'string') throw new Error(`call.args[${index}] must be a string`);
	return value;
}

function objectArg(args: readonly unknown[], index: number): object | undefined {
	const value = args[index];
	if (value === undefined) return undefined;
	if (typeof value !== 'object' || value === null) {
		throw new Error(`call.args[${index}] must be an object`);
	}
	return value;
}

/** Calls `call.method` and returns its normalized value. */
async function invoke(
	client: PoliPage,
	call: SdkCall,
	signal: AbortSignal | undefined,
): Promise<unknown> {
	const { args } = call;
	switch (call.method) {
		case 'render.pdf': {
			const input = objectArg(args, 0) as RenderInput;
			return bytes(await client.render.pdf({ ...input, signal }));
		}
		case 'render.pdfStream': {
			const input = objectArg(args, 0) as RenderInput;
			const stream = await client.render.pdfStream({ ...input, signal });
			return bytes(new Uint8Array(await new Response(stream).arrayBuffer()));
		}
		case 'render.document': {
			const input = objectArg(args, 0) as RenderInput;
			return descriptor(await client.render.document({ ...input, signal }));
		}
		case 'render.preview': {
			// N-PREVIEW
			const input = objectArg(args, 0) as RenderInput;
			const { html, pageCount } = await client.render.preview({ ...input, signal });
			return { html, pageCount };
		}
		case 'auth.whoami':
			return identityResult(await client.auth.whoami({ signal }));
		case 'documents.get':
			return descriptor(await client.documents.get(stringArg(args, 0), { signal }));
		case 'documents.preview': {
			// N-PREVIEW
			const { html, pageCount } = await client.documents.preview(stringArg(args, 0), {
				signal,
			});
			return { html, pageCount };
		}
		case 'documents.thumbnails':
			// N-THUMBS-ARRAY: the SDK already returns the unwrapped array.
			return await client.documents.thumbnails(
				stringArg(args, 0),
				objectArg(args, 1),
				{ signal },
			);
		case 'documents.delete':
			// N-DELETE-NULL
			await client.documents.delete(stringArg(args, 0), { signal });
			return null;
		case 'documents.proof':
			return proofResult(await client.documents.proof(stringArg(args, 0), { signal }));
		case 'documents.verify':
			return verifyResult(await client.documents.verify(stringArg(args, 0), { signal }));
		default:
			throw new Error(`Unknown SDK method in the contract: ${call.method}`);
	}
}

// ---------------------------------------------------------------------------
// Running and comparing one case
// ---------------------------------------------------------------------------

type ActualEvent =
	| { type: 'request'; attempt: number }
	| { type: 'retry'; attempt: number; delayMs: number };

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function header(req: RecordedRequest, name: string): string | undefined {
	const value = req.headers[name];
	return Array.isArray(value) ? value.join(', ') : value;
}

/**
 * Each expected header as its pattern when the value sent matches it, else as that value. The
 * pattern of `User-Agent` accepts every SDK's `<lang>`, so this SDK's own is checked too.
 */
function describeHeaders(
	req: RecordedRequest,
	expected: Readonly<Record<string, string>>,
): Record<string, string> {
	return Object.fromEntries(
		Object.entries(expected).map(([name, pattern]) => {
			const value = header(req, name.toLowerCase());
			const matches =
				value !== undefined &&
				new RegExp(pattern).test(value) &&
				(name.toLowerCase() !== 'user-agent' || value.startsWith('poli-page-sdk-node/'));
			return [name, matches ? pattern : `unexpected value: ${value ?? '(absent)'}`];
		}),
	);
}

/**
 * The recorded requests in the shape of `expect.requests`. A field that breaks the expectation
 * keeps the observed value, so the diff shows it.
 */
function describeRequests(
	recorded: readonly RecordedRequest[],
	expected: readonly ExpectedRequest[],
	apiKey: string,
): unknown[] {
	let firstKey: string | undefined;
	return recorded.map((req, i) => {
		const want = expected[i];
		const authorization = header(req, 'authorization');
		const auth =
			authorization === undefined
				? 'none'
				: authorization === `Bearer ${apiKey}`
					? 'bearer'
					: `unexpected Authorization: ${authorization}`;
		const key = header(req, 'idempotency-key');
		let idempotencyKey: string;
		if (key === undefined) {
			idempotencyKey = 'absent';
		} else if (!UUID_V4.test(key)) {
			idempotencyKey = `not a lowercase UUID v4: ${key}`;
		} else {
			firstKey ??= key;
			idempotencyKey = key === firstKey ? 'stable' : `changed: ${firstKey} then ${key}`;
		}
		const out: Record<string, unknown> = {
			method: req.method,
			path: req.path,
			auth,
			idempotencyKey,
		};
		if (want?.headers !== undefined) out.headers = describeHeaders(req, want.headers);
		if (want !== undefined && 'json' in want) {
			try {
				out.json = JSON.parse(req.body) as unknown;
			} catch {
				out.json = `body is not JSON: ${req.body}`;
			}
		}
		if (want?.minGapMsBefore !== undefined) {
			const previous = recorded[i - 1];
			// N-DURATION-MS: the measured gap is compared in integer milliseconds, so a
			// timer firing a fraction of a millisecond early is not a short wait.
			const gap = previous === undefined ? 0 : Math.round(req.at - previous.at);
			out.minGapMsBefore =
				gap >= want.minGapMsBefore ? want.minGapMsBefore : `only ${gap.toFixed(1)} ms`;
		}
		return out;
	});
}

/** The observed events, with a delay inside an expected range shown as that range. */
function describeEvents(
	actual: readonly ActualEvent[],
	expected: readonly ExpectedEvent[],
): unknown[] {
	return actual.map((event, i) => {
		const want = expected[i];
		if (
			event.type === 'retry' &&
			want?.type === 'retry' &&
			typeof want.delayMs === 'object' &&
			event.delayMs >= want.delayMs.min &&
			event.delayMs < want.delayMs.max
		) {
			return { ...event, delayMs: want.delayMs };
		}
		return event;
	});
}

/** Expectations cut at the `stopAfterRetryEvents`-th retry event, when the case sets one. */
function expectedPrefix(c: SdkCase): {
	events: readonly ExpectedEvent[];
	requests: readonly ExpectedRequest[];
	checkResult: boolean;
} {
	const stop = c.stopAfterRetryEvents;
	if (stop === undefined) {
		return { events: c.expect.events, requests: c.expect.requests, checkResult: true };
	}
	let retries = 0;
	const end = c.expect.events.findIndex(
		(event) => event.type === 'retry' && ++retries === stop,
	);
	if (end === -1) throw new Error(`stopAfterRetryEvents ${stop}: the case has fewer retries`);
	const events = c.expect.events.slice(0, end + 1);
	const attempts = events.filter((event) => event.type === 'request').length;
	return { events, requests: c.expect.requests.slice(0, attempts), checkResult: false };
}

/** `localProjectCheck`: this SDK rejects an empty `project` before any request. */
const KNOWN_REQUIREMENTS = ['cancellation', 'localProjectCheck'];

async function runCase(c: SdkCase): Promise<void> {
	if (c.requires !== undefined && !KNOWN_REQUIREMENTS.includes(c.requires)) {
		throw new Error(`Unknown case requirement: ${c.requires}`);
	}
	const server = await startMockServer(c.responses);
	const apiKey = c.apiKey ?? TEST_API_KEY;
	const events: ActualEvent[] = [];
	const needsSignal = c.call.cancelAfterMs !== undefined || c.stopAfterRetryEvents !== undefined;
	const controller = needsSignal ? new AbortController() : undefined;
	let cancelTimer: ReturnType<typeof setTimeout> | undefined;
	let retries = 0;
	let result: NormalizedResult;
	// A placeholder: the clock starts right before `invoke` below. The `catch`
	// also reads it when the client constructor throws, before that line.
	let callStart = performance.now();
	let callMs: number;
	try {
		const client = new PoliPage({
			apiKey,
			baseUrl: server.origin,
			...(c.options && {
				maxRetries: c.options.maxRetries,
				retryDelay: c.options.retryDelayMs,
				timeout: c.options.timeoutMs,
			}),
			onRequest: (e) => events.push({ type: 'request', attempt: e.attempt }),
			onRetry: (e) => {
				// N-DURATION-MS: Node durations are already integer milliseconds.
				events.push({ type: 'retry', attempt: e.attempt, delayMs: e.delayMs });
				retries += 1;
				if (retries === c.stopAfterRetryEvents) controller?.abort();
			},
		});
		if (c.call.cancelAfterMs !== undefined) {
			cancelTimer = setTimeout(() => controller?.abort(), c.call.cancelAfterMs);
		}
		callStart = performance.now();
		result = { ok: true, value: await invoke(client, c.call, controller?.signal) };
		callMs = performance.now() - callStart;
	} catch (err) {
		// Stop the clock before anything else: the call has thrown.
		callMs = performance.now() - callStart;
		result = { ok: false, error: normalizeError(err) };
	} finally {
		clearTimeout(cancelTimer);
		await server.close();
	}

	const want = expectedPrefix(c);
	const mock = server.origin;
	expect(describeRequests(server.requests, want.requests, apiKey), 'requests').toEqual(
		substitute(want.requests, mock),
	);
	expect(describeEvents(events, want.events), 'onRequest / onRetry events').toEqual(want.events);
	if (c.expect.minCallMs !== undefined) {
		// N-DURATION-MS: compared in integer milliseconds, on a monotonic clock.
		const took = Math.round(callMs);
		expect(
			took >= c.expect.minCallMs ? c.expect.minCallMs : `only ${took} ms`,
			'minCallMs',
		).toBe(c.expect.minCallMs);
	}
	if (want.checkResult) {
		expect(result, 'result').toEqual(substitute(c.expect.result, mock));
	}
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

const contractPath = process.env.POLI_CONTRACT;
if (!contractPath) {
	throw new Error(
		'POLI_CONTRACT is not set: give it the path of the contract.json pinned in api-contract.pin',
	);
}

const contract = loadContract(contractPath);
const sdkCases = contract.cases.filter(isSdkCase);
const passed: string[] = [];

describe('API contract', () => {
	it('has SDK cases, and no case of a kind this test does not know', () => {
		expect(sdkCases.length, 'kind "sdk" cases').toBeGreaterThan(0);
		const unknownKinds = contract.cases
			.map((c) => c.kind)
			.filter((kind) => kind !== 'sdk' && kind !== 'impl');
		expect(unknownKinds, 'case kinds other than "sdk" and "impl"').toEqual([]);
	});

	it('applies only the normalizations the contract allows', () => {
		const allowed = contract.policy.normalizations;
		const disallowed = NORMALIZATIONS_USED.filter((id) => !allowed.includes(id));
		expect(disallowed, 'normalizations the contract no longer allows').toEqual([]);
	});

	// This SDK supports cancellation, so no case is left out for it.
	it('lists node as supporting cancellation', () => {
		expect(contract.policy.cancellationSdks).toContain('node');
	});

	for (const c of sdkCases) {
		it(
			c.id,
			async () => {
				await runCase(c);
				passed.push(c.id);
			},
			CASE_TIMEOUT_MS,
		);
	}

	// Stays last: it reads what the case tests above recorded.
	it('passed every SDK case of the contract', () => {
		expect([...passed].sort(), 'ids of the cases that passed').toEqual(
			sdkCases.map((c) => c.id).sort(),
		);
	});
});

describe('API surface census', () => {
	const root = resolve(__dirname, '..');
	/** Every run fetches the census and installs its grammars into a new temporary directory. */
	const INSTALL_TIMEOUT_MS = 180_000;
	let census: Census;

	beforeAll(async () => {
		census = await installCensus(join(root, 'api-contract.pin'), contractPath);
	}, INSTALL_TIMEOUT_MS);

	afterAll(() => census?.remove());

	it('leaves no temporary directory when the install fails', async () => {
		const sandbox = await mkdtemp(join(tmpdir(), 'poli-failed-install-'));
		try {
			const temp = join(sandbox, 'tmp');
			await mkdir(temp);
			// git refuses this ref before it reaches the network.
			const pin = join(sandbox, 'api-contract.pin');
			await writeFile(pin, 'not..a-ref v0.0.0\n');
			// `os.tmpdir()` reads TMPDIR, or TEMP on Windows.
			vi.stubEnv('TMPDIR', temp);
			vi.stubEnv('TEMP', temp);
			await expect(installCensus(pin, contractPath)).rejects.toThrow('not..a-ref');
			expect(await readdir(temp)).toEqual([]);
		} finally {
			vi.unstubAllEnvs();
			await rm(sandbox, { recursive: true, force: true });
		}
	});

	it('finds no missing and no extra method, param or error code', async () => {
		expect(await census.run(root)).toEqual([]);
	}, CASE_TIMEOUT_MS);

	it('finds the generated reference and the README covering the contract', async () => {
		// scripts/ is outside the root tsconfig; loading main.ts writes the reference.
		await import(/* @vite-ignore */ join(root, 'scripts', 'extract-api', 'main.ts'));
		expect(await census.docs(root)).toEqual([]);

		const page = join('docs', 'src', 'content', 'docs', 'reference', 'methods', 'auth-whoami.mdx');
		const mdx = await readFile(join(root, page));
		await rm(join(root, page));
		try {
			expect(await census.docs(root)).toEqual([`${page}: missing or empty (auth.whoami)`]);
		} finally {
			await writeFile(join(root, page), mdx);
		}
	}, INSTALL_TIMEOUT_MS);

	it('finds the edge demo listing every demo route of the contract', async () => {
		const file = join('demo', 'edge', 'cloudflare-worker', 'public', 'demo-manifest.json');
		expect(await census.manifest(root, file)).toEqual([]);
	}, CASE_TIMEOUT_MS);

	it('accepts the demo kit of a checkout that rewrote its line endings, as on Windows', async () => {
		const clone = await mkdtemp(join(tmpdir(), 'poli-crlf-'));
		try {
			await promisify(execFile)('git', ['clone', '-q', '--config', 'core.autocrlf=true', root, clone], {
				env: envWithout(/^GIT_/),
			});
			const file = join('demo', 'edge', 'cloudflare-worker', 'public', 'demo-manifest.json');
			expect(await census.manifest(clone, file)).toEqual([]);
		} finally {
			await rm(clone, { recursive: true, force: true });
		}
	}, CASE_TIMEOUT_MS);

	it.each([
		{
			where: 'a namespace',
			file: 'types.ts',
			declaration: 'export interface RenderNamespace {',
			member: 'fakeMethod(): void;',
			problem: 'RenderNamespace: extra method render.fakeMethod',
		},
		{
			where: 'the client',
			file: 'index.ts',
			declaration: 'export class PoliPage {',
			member: 'fakeMethod(): void {}',
			problem: 'PoliPage: extra client member fakeMethod',
		},
	])('fails on a public method of $where the contract does not have', async (extra) => {
		const copy = await mkdtemp(join(tmpdir(), 'poli-fake-method-'));
		try {
			await cp(join(root, 'src'), join(copy, 'src'), { recursive: true });
			await cp(join(root, 'surface.map'), join(copy, 'surface.map'));
			const path = join(copy, 'src', extra.file);
			const source = await readFile(path, 'utf8');
			await writeFile(path, source.replace(extra.declaration, `${extra.declaration}\n\t${extra.member}`));
			expect(await census.run(copy)).toEqual([extra.problem]);
		} finally {
			await rm(copy, { recursive: true, force: true });
		}
	}, CASE_TIMEOUT_MS);
});
