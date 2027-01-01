import type { PoliPageError } from './error.js';

/**
 * Canonical Poli Page page formats. The full list is documented in the
 * platform spec (`docs/spec/page-formats.md`) and must match every other SDK.
 */
export type PageFormat =
	| 'A3'
	| 'A4'
	| 'A5'
	| 'A6'
	| 'B4'
	| 'B5'
	| 'Letter'
	| 'Legal'
	| 'Tabloid'
	| 'Executive'
	| 'Statement'
	| 'Folio';

export type Orientation = 'portrait' | 'landscape';

/**
 * Free-form caller metadata. Forwarded to the API as-is and echoed back
 * on responses that support it. Not interpreted, indexed, or validated
 * by the SDK.
 *
 * Values are limited to primitives (`string | number | boolean`); nested
 * objects and arrays are not supported by the wire format.
 */
export type RenderMetadata = Record<string, string | number | boolean>;

/**
 * Input accepted by every render method: a project and one of its templates,
 * by slug. The render uses the project's copy published in the API key's
 * environment; there is no version to pick and no inline HTML.
 */
export interface RenderInput {
	/** Project slug. */
	project: string;
	/** Template slug within the project. */
	template: string;
	/** Template data (variables, locale hints, etc.). Required. */
	data: Record<string, unknown>;
	/** Page format override. */
	format?: PageFormat;
	/** Page orientation override. */
	orientation?: Orientation;
	/** BCP 47 locale (e.g. `en-US`, `fr-FR`) for page numbers and formatting. */
	locale?: string;
	/**
	 * Caller-supplied metadata. Free-form key-value pairs, forwarded to the
	 * API and echoed on the document descriptor. Not interpreted by the SDK.
	 */
	metadata?: RenderMetadata;
	/** Optional caller cancellation. Composed with the SDK's internal timeout. Not sent. */
	signal?: AbortSignal;
	/** Optional override for the auto-generated UUID v4 idempotency key. Sent as a header. */
	idempotencyKey?: string;
}

/**
 * Result of `client.documents.preview(id)` and `client.render.preview(input)`:
 * the paginated HTML and its page count.
 */
export interface DocumentPreviewResult {
	html: string;
	pageCount: number;
}

/**
 * Storage class of a stored document. An open set: a value this SDK does not
 * know yet is returned as is.
 */
export type DocumentStorage = 'ephemeral' | 'permanent' | (string & {});

/**
 * Something the render did without failing, as listed in
 * `DocumentDescriptor.diagnostics`.
 */
export interface Diagnostic {
	/**
	 * `clipped`, `missing-asset`, `dropped-font`, `missing-character`, `ignored-attribute` or
	 * `ignored-style` today. An open set: a value the SDK does not know is returned unchanged.
	 */
	kind: string;
	/** Description of what happened. */
	message: string;
	/** The element concerned, sent for `clipped`. */
	elementId?: string;
	/** The file concerned, sent for `missing-asset` and `dropped-font`. */
	path?: string;
}

/**
 * Wire-shape representation of a stored document. The public type
 * `DocumentDescriptor` extends this with a `downloadPdf` method.
 *
 * @internal
 */
export interface RawDocumentDescriptor {
	documentId: string;
	organizationId: string;
	projectId: string | null;
	projectSlug: string | null;
	templateId: string | null;
	templateSlug: string | null;
	/**
	 * Name of the environment the document was rendered in (the API key's
	 * environment), e.g. `sandbox`, `live` or `staging`. Any name the API
	 * returns is passed through unchanged.
	 */
	environment: string;
	apiKeyId: string | null;
	format: PageFormat;
	orientation: Orientation | null;
	locale: string | null;
	pageCount: number;
	sizeBytes: number;
	/**
	 * SHA-256 of the PDF, 64 lowercase hex characters, recorded at render
	 * time. `null` when no hash was recorded, or when the API is older than
	 * 0.19 and does not send it.
	 */
	sha256: string | null;
	createdAt: string;
	metadata: RenderMetadata;
	/**
	 * When the API deletes the stored document (ISO 8601), or `null` when it
	 * is kept until deleted. An ephemeral document is gone after this time:
	 * download the PDF right after the render if you need it. The SDK never
	 * compares it with its own clock: a deleted document is the API's
	 * `410 DOCUMENT_GONE`. `null` too when the API is older than 0.26 and
	 * does not send it.
	 */
	deleteAfter: string | null;
	/**
	 * How the document is stored: `ephemeral` (deleted at `deleteAfter`) or
	 * `permanent`. Any other value the API returns is passed through
	 * unchanged. `null` when the API is older than 0.26 and does not send it.
	 */
	storage: DocumentStorage | null;
	/**
	 * What the render did silently, such as clipping an element; empty when
	 * there is nothing to report. Absent when the API does not send it, as on
	 * `documents.get` or an older API.
	 */
	diagnostics?: Diagnostic[];
	presignedPdfUrl: string;
	expiresAt: string;
}

/**
 * Stored document returned by `client.render.document` and
 * `client.documents.get`. Top-level fields are system-controlled;
 * `metadata` echoes caller-supplied data. `downloadPdf()` fetches the
 * PDF bytes from `presignedPdfUrl` on demand.
 */
export interface DocumentDescriptor extends RawDocumentDescriptor {
	/**
	 * Fetch the PDF bytes from `presignedPdfUrl`. The URL has a 15-minute
	 * TTL — if it expired, call `documents.get(id)` to refresh and retry.
	 * Throws `PoliPageError` with `code: 'DOWNLOAD_FAILED'` on non-2xx (with
	 * the storage `status`) or network failures, and `code: 'aborted'` when
	 * `signal` aborts the request. Never retried.
	 *
	 * @param options - Request options, such as an `AbortSignal` to cancel the download.
	 * @example
	 * ```ts
	 * const pdf = await doc.downloadPdf();
	 * // Or with cancellation:
	 * const pdf = await doc.downloadPdf({ signal: AbortSignal.timeout(10_000) });
	 * ```
	 */
	downloadPdf(options?: { signal?: AbortSignal }): Promise<Uint8Array>;
}

/**
 * Options for `client.documents.thumbnails(id, options?)`. Spec §6.3.
 * Every option is optional; an unset option is not sent and the API's
 * default applies. The SDK does not check bounds: the API answers
 * `400 VALIDATION_ERROR` to an out-of-range value.
 */
export interface ThumbnailOptions {
	/** Short side of each page in pixels, whatever its orientation, 50–2000. API default `400`. */
	shortSide?: number;
	/** @deprecated Use `shortSide`. The API refuses both together. */
	width?: number;
	/** Output format. API default `jpeg`. */
	format?: 'jpeg' | 'webp' | 'png';
	/** Image quality 1–100. Only valid when `format` is `jpeg`. */
	quality?: number;
	/** Generate only these pages (1-based). */
	pages?: number[];
}

/**
 * Per-call options of the `client.documents` methods.
 */
export interface DocumentsRequestOptions {
	/**
	 * Cancel the call: an abort during a request or during the wait before a
	 * retry throws `PoliPageError` with `code: 'aborted'`, never retried.
	 */
	signal?: AbortSignal;
}

/**
 * Per-call options of `client.auth.whoami`.
 */
export interface AuthRequestOptions {
	/**
	 * Cancel the call: an abort during a request or during the wait before a
	 * retry throws `PoliPageError` with `code: 'aborted'`, never retried.
	 */
	signal?: AbortSignal;
}

/** How the caller authenticated: the `auth` part of `client.auth.whoami()`. */
export interface IdentityAuth {
	/** `api-key` for an API key; `session` for a dashboard session. */
	mode: 'session' | 'api-key';
	/** `standard` or `service` for an API key; `null` otherwise. */
	keyType: 'standard' | 'service' | null;
	/** Name of the environment of the key, e.g. `sandbox`; `null` when none. */
	environment: string | null;
	/** The caller's role in the organization; `null` for a key with none. */
	role: 'owner' | 'admin' | 'developer' | null;
	/** Expiry of the key, ISO 8601; `null` when it does not expire. */
	expiresAt: string | null;
	/** The project slugs the key is restricted to; `null` when unrestricted. */
	projects: string[] | null;
	/** The service account of a service key; `null` otherwise. */
	serviceAccount: { id: string; name: string } | null;
}

/** The API key that made the call: the `key` part of `client.auth.whoami()`. */
export interface IdentityKey {
	id: string;
	name: string;
	/** The fixed start of the key, e.g. `pp_sandbox_`. */
	prefix: string;
	/** The key with its middle hidden, e.g. `pp_sandbox_3f9a...d7e8`. */
	preview: string;
	/** ISO 8601. */
	createdAt: string;
	/** ISO 8601; `null` when the key was never used. */
	lastUsedAt: string | null;
}

/** The organization of the caller: the `org` part of `client.auth.whoami()`. */
export interface IdentityOrg {
	id: string;
	slug: string;
	name: string;
	tier: string;
	lifecycleStatus: string;
}

/**
 * Result of `client.auth.whoami()`: who the API key is. `key` and `org` are
 * `null` when the answer has none (a dashboard session without a key or an
 * organization).
 */
export interface Identity {
	auth: IdentityAuth;
	key: IdentityKey | null;
	org: IdentityOrg | null;
}

/**
 * A single page thumbnail returned by `documents.thumbnails`. Spec §6.3.
 */
export interface Thumbnail {
	page: number;
	width: number;
	height: number;
	contentType: string;
	/** Base64-encoded image bytes. */
	data: string;
}

/**
 * The document a proof is about, as recorded at render time. Part of
 * `DocumentProof`.
 */
export interface DocumentProofDocument {
	id: string;
	organizationId: string;
	/** `null` once the project is deleted or moved. */
	projectId: string | null;
	projectSlug: string | null;
	templateSlug: string | null;
	/** Name of the environment the document was rendered in. */
	environment: string;
	/** Render time, ISO 8601. */
	createdAt: string;
	pageCount: number;
	sizeBytes: number;
	/** Page format used. */
	format: string;
	/**
	 * `available`, `deleted` or `expired` today. An open set: a value the SDK
	 * does not know is returned unchanged.
	 */
	state: string;
}

/**
 * The hashes a proof records. Part of `DocumentProof`.
 */
export interface DocumentProofHashes {
	/** SHA-256 of the PDF, 64 lowercase hex characters. */
	pdfSha256: string;
	/** Hash of the render's `data` in canonical form, when recorded. */
	dataSha256: string | null;
	/** Hash of the template bundle, when recorded. */
	bundleHash: string | null;
}

/**
 * The proof of a document's generation, as signed by Poli Page. The SDK
 * validates none of these values: a `type`, `version` or `document.state`
 * it does not know comes back as the API sent it.
 */
export interface DocumentProof {
	/** Issuer of the proof. */
	iss: string;
	/** Issue time, seconds since the epoch. */
	iat: number;
	/** Kind of proof, `poli-page.document-proof` today. */
	type: string;
	/** Version of the payload layout, `1` today. */
	version: number;
	document: DocumentProofDocument;
	hashes: DocumentProofHashes;
	/** Version of the rendering engine; `null` when it was not recorded. */
	engineVersion: string | null;
}

/**
 * Result of `client.documents.proof(id)`: the proof and the same payload
 * signed by Poli Page as a compact JWS (ES256). The SDK does not verify the
 * signature: verify `jws` with a JOSE library against the keys published at
 * `GET /.well-known/jwks.json`.
 */
export interface DocumentProofResult {
	proof: DocumentProof;
	/** The proof signed by Poli Page, as a compact JWS (ES256). */
	jws: string;
}

/**
 * A document whose PDF has the hash given to `documents.verify`.
 */
export interface IntegrityMatch {
	documentId: string;
	/** `null` once unknown. */
	projectSlug: string | null;
	/** `null` once unknown. */
	templateSlug: string | null;
	/** Name of the environment the document was rendered in. */
	environment: string;
	/** Render time, ISO 8601. */
	createdAt: string;
	/**
	 * `available`, `deleted` or `expired` today. An open set: a value the SDK
	 * does not know is returned unchanged.
	 */
	state: string;
}

/**
 * Result of `client.documents.verify(sha256)` and of the helpers that hash
 * locally and call it. No match is an empty list, never an error.
 */
export interface VerifyResult {
	/** The matching documents, newest first. */
	matches: IntegrityMatch[];
}

export interface RequestEvent {
	method: string;
	url: string;
	attempt: number;
}

/**
 * Passed to `onResponse` once a 2xx API answer has been read in full. A 2xx
 * whose body fails to arrive (dropped connection, timeout, cancellation) is a
 * failed attempt and fires no `onResponse`.
 */
export interface ResponseEvent {
	status: number;
	/** The answer's `x-request-id` header, when present. */
	requestId?: string;
	/** From the start of the attempt until the whole body was read, in ms. */
	durationMs: number;
}

export interface RetryEvent {
	attempt: number;
	delayMs: number;
	reason: PoliPageError;
}

export interface PoliPageOptions {
	apiKey: string;
	baseUrl?: string;
	maxRetries?: number;
	retryDelay?: number;
	timeout?: number;
	onRequest?: (e: RequestEvent) => void;
	/**
	 * Called once per successful attempt, after the whole 2xx answer was read
	 * (the presigned PDF download fires no hook).
	 */
	onResponse?: (e: ResponseEvent) => void;
	onRetry?: (e: RetryEvent) => void;
	onError?: (err: PoliPageError) => void;
}

/**
 * The auth namespace exposed as `client.auth`.
 */
export interface AuthNamespace {
	/**
	 * Return the identity of the API key: how it authenticated, the key and
	 * its organization. GET `/v1/me`. Also a cheap check that a key is valid.
	 *
	 * @example
	 * ```ts
	 * const { auth, key, org } = await client.auth.whoami();
	 * console.log(auth.environment, key?.name, org?.slug);
	 * ```
	 *
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	whoami(options?: AuthRequestOptions): Promise<Identity>;
}

/**
 * The render namespace exposed as `client.render`. Hosts the three
 * render operations, all backed by `POST /v1/render`, and `preview`.
 */
export interface RenderNamespace {
	/**
	 * Render a PDF and return its raw bytes. Two HTTP calls under the hood:
	 * `POST /v1/render` to produce a stored document, then `GET presignedPdfUrl`
	 * to fetch the bytes.
	 *
	 * @example
	 * ```ts
	 * const pdf = await client.render.pdf({
	 *   project: 'billing',
	 *   template: 'invoice',
	 *   data: { invoiceNumber: 'INV-001' },
	 * });
	 * ```
	 *
	 * @param input - What to render: the project, the template, its data and the render options.
	 */
	pdf(input: RenderInput): Promise<Uint8Array>;

	/**
	 * Like `render.pdf` but returns a `ReadableStream` of the PDF bytes.
	 *
	 * @example
	 * ```ts
	 * const stream = await client.render.pdfStream({
	 *   project: 'billing', template: 'invoice', data: { ... },
	 * });
	 * return new Response(stream, { headers: { 'content-type': 'application/pdf' } });
	 * ```
	 *
	 * @param input - What to render: the project, the template, its data and the render options.
	 */
	pdfStream(input: RenderInput): Promise<ReadableStream<Uint8Array>>;

	/**
	 * Render a PDF, store it server-side, and return a flat document descriptor.
	 * Like `render.pdf` but skips the auto-download — caller fetches the PDF
	 * via `result.downloadPdf()` (or stores `documentId` for later via
	 * `client.documents.get(id).downloadPdf()`).
	 *
	 * Calls `POST /v1/render`. Same wire endpoint as `render.pdf` — the
	 * difference is that `pdf` chains a second fetch.
	 *
	 * @example
	 * ```ts
	 * const doc = await client.render.document({
	 *   project: 'billing', template: 'invoice',
	 *   data: { ... },
	 *   metadata: { customerId: 'cust_123' },
	 * });
	 * await db.invoices.update({ id: 'INV-001' }, { documentId: doc.documentId });
	 * ```
	 *
	 * @param input - What to render: the project, the template, its data and the render options.
	 */
	document(input: RenderInput): Promise<DocumentDescriptor>;

	/**
	 * Render the paginated HTML of a template without producing a PDF. Calls
	 * `POST /v1/preview` with the same input as `render.document`. Nothing is
	 * stored: unlike `documents.preview` there is no document id.
	 *
	 * @example
	 * ```ts
	 * const { html, pageCount } = await client.render.preview({
	 *   project: 'billing', template: 'invoice',
	 *   data: { invoiceNumber: 'INV-001' },
	 * });
	 * ```
	 *
	 * @param input - What to render: the project, the template, its data and the render options.
	 */
	preview(input: RenderInput): Promise<DocumentPreviewResult>;
}

/**
 * The documents namespace exposed as `client.documents`. Hosts the
 * stored-document operations and the document integrity checks.
 */
export interface DocumentsNamespace {
	/**
	 * Retrieve a stored document's descriptor with a fresh presigned URL.
	 * Spec §6.1. GET `/v1/documents/:id`.
	 *
	 * @example
	 * ```ts
	 * const doc = await client.documents.get('doc_abc123');
	 * const pdf = await doc.downloadPdf();
	 * // Or with cancellation:
	 * const doc = await client.documents.get('doc_abc123', { signal: AbortSignal.timeout(5_000) });
	 * ```
	 *
	 * @param id - The id of the stored document.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	get(id: string, options?: DocumentsRequestOptions): Promise<DocumentDescriptor>;

	/**
	 * Retrieve a stored document's paginated HTML. No counter — the engine
	 * performs no work. Spec §6.2. GET `/v1/documents/:id/preview`.
	 *
	 * @example
	 * ```ts
	 * const { html, pageCount } = await client.documents.preview('doc_abc123');
	 * ```
	 *
	 * @param id - The id of the stored document.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	preview(id: string, options?: DocumentsRequestOptions): Promise<DocumentPreviewResult>;

	/**
	 * Generate page thumbnails for a stored document. Spec §6.3.
	 * POST `/v1/documents/:id/thumbnails`. Every option is optional.
	 *
	 * @example
	 * ```ts
	 * const thumbs = await client.documents.thumbnails('doc_abc123');
	 * const webp = await client.documents.thumbnails('doc_abc123', {
	 *   shortSide: 840,
	 *   format: 'webp',
	 * });
	 * ```
	 *
	 * @param id - The id of the stored document.
	 * @param options - Short side, format, quality and pages of the thumbnails; an unset field takes the API's default.
	 * @param requestOptions - Request options, such as an `AbortSignal` to cancel the call.
	 */
	thumbnails(
		id: string,
		options?: ThumbnailOptions,
		requestOptions?: DocumentsRequestOptions,
	): Promise<Thumbnail[]>;

	/**
	 * Soft-delete a stored document. The PDF is purged from storage;
	 * metadata is retained for audit. Spec §6.4. DELETE `/v1/documents/:id`.
	 * Idempotent: deleting an already-deleted document resolves too.
	 *
	 * @example
	 * ```ts
	 * await client.documents.delete('doc_abc123');
	 * ```
	 *
	 * @param id - The id of the stored document.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	delete(id: string, options?: DocumentsRequestOptions): Promise<void>;

	/**
	 * Retrieve the proof of a document's generation and the same payload
	 * signed by Poli Page as a compact JWS. GET `/v1/documents/:id/proof`.
	 * Unlike the other documents methods it also answers for a deleted or
	 * expired document (`proof.document.state`). A document with no recorded
	 * hash raises `PROOF_NOT_AVAILABLE` (404).
	 *
	 * The SDK does not verify the signature: verify `jws` with a JOSE library
	 * against the keys published at `GET /.well-known/jwks.json`.
	 *
	 * @example
	 * ```ts
	 * const { proof, jws } = await client.documents.proof('doc_abc123');
	 * console.log(proof.hashes.pdfSha256, proof.document.state);
	 * ```
	 *
	 * @param id - The id of the stored document.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	proof(id: string, options?: DocumentsRequestOptions): Promise<DocumentProofResult>;

	/**
	 * Find the documents whose PDF has this SHA-256. POST
	 * `/v1/integrity/verify`. Searches the key's organization, environment
	 * and project scope; no match is an empty `matches` list. The hash is
	 * sent as given: a value that is not 64 lowercase hex characters gets the
	 * API's `400 VALIDATION_ERROR`.
	 *
	 * @example
	 * ```ts
	 * const { matches } = await client.documents.verify(sha256);
	 * if (matches.length === 0) console.log('Not a Poli Page document');
	 * ```
	 *
	 * @param sha256 - The SHA-256 of the PDF, as 64 lowercase hex characters.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	verify(sha256: string, options?: DocumentsRequestOptions): Promise<VerifyResult>;

	/**
	 * Hash the bytes locally with SHA-256 (WebCrypto, so it runs on edge
	 * runtimes too) and call `verify`. The bytes are never uploaded. To
	 * verify a file on disk without loading it in memory, use `verifyFile`
	 * from `@poli-page/sdk/node`.
	 *
	 * @example
	 * ```ts
	 * const { matches } = await client.documents.verifyBytes(pdfBytes);
	 * ```
	 *
	 * @param bytes - The PDF bytes to hash locally.
	 * @param options - Request options, such as an `AbortSignal` to cancel the call.
	 */
	verifyBytes(
		bytes: Uint8Array | ArrayBuffer,
		options?: DocumentsRequestOptions,
	): Promise<VerifyResult>;
}
