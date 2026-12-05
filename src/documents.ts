import { attachDownloadPdf } from './internal/download.js';
import { sha256Hex } from './internal/sha256.js';
import type { SdkContext } from './render.js';
import type {
	DocumentDescriptor,
	DocumentPreviewResult,
	DocumentProofResult,
	DocumentsNamespace,
	DocumentsRequestOptions,
	RawDocumentDescriptor,
	Thumbnail,
	ThumbnailOptions,
	VerifyResult,
} from './types.js';

/**
 * Implementation of `client.documents.get`. Wired by `createDocumentsNamespace`
 * (Task 7) and not intended for direct caller use.
 *
 * GETs `/v1/documents/:id`, parses the wire response, and returns a
 * `DocumentDescriptor` with the `downloadPdf` helper attached. Spec §6.1.
 */
export async function documentsGet(
	ctx: SdkContext,
	id: string,
	options?: DocumentsRequestOptions,
): Promise<DocumentDescriptor> {
	const response = await ctx.get(`/v1/documents/${encodeURIComponent(id)}`, options?.signal);
	const raw = (await ctx.json(response)) as RawDocumentDescriptor;
	return attachDownloadPdf(raw, ctx.timeout);
}

/**
 * Implementation of `client.documents.preview`. Wired by
 * `createDocumentsNamespace`.
 *
 * GETs `/v1/documents/:id/preview` and returns the stored paginated HTML.
 * The deployed API responds with `text/html` directly (not a JSON envelope)
 * and exposes the page count via the `X-Document-Page-Count` response
 * header — the SDK assembles the `DocumentPreviewResult` envelope here.
 * No counter increments — the engine performs no work.
 */
export async function documentsPreview(
	ctx: SdkContext,
	id: string,
	options?: DocumentsRequestOptions,
): Promise<DocumentPreviewResult> {
	const response = await ctx.get(
		`/v1/documents/${encodeURIComponent(id)}/preview`,
		options?.signal,
	);
	const html = await response.text();
	const raw = response.headers.get('X-Document-Page-Count');
	const parsed = raw !== null ? Number.parseInt(raw, 10) : Number.NaN;
	const pageCount = Number.isFinite(parsed) ? parsed : 0;
	return { html, pageCount };
}

/**
 * Implementation of `client.documents.thumbnails`. Wired by
 * `createDocumentsNamespace`.
 *
 * POSTs `/v1/documents/:id/thumbnails` with the options object nested
 * under a `thumbnails` key (deployed-API wire shape), or `{}` when no option
 * is set so every API default applies. Options are not range-checked here:
 * the API answers `400 VALIDATION_ERROR`. Unwraps the server envelope
 * `{ thumbnails: [...] }` from the response and returns the array.
 */
export async function documentsThumbnails(
	ctx: SdkContext,
	id: string,
	options?: ThumbnailOptions,
	requestOptions?: DocumentsRequestOptions,
): Promise<Thumbnail[]> {
	const anySet = options !== undefined && Object.values(options).some((v) => v !== undefined);
	const response = await ctx.post(
		`/v1/documents/${encodeURIComponent(id)}/thumbnails`,
		anySet ? { thumbnails: options } : {},
		requestOptions?.signal,
	);
	const result = (await ctx.json(response)) as { thumbnails: Thumbnail[] };
	return result.thumbnails;
}

/**
 * Implementation of `client.documents.delete`. Wired by
 * `createDocumentsNamespace`.
 *
 * DELETEs `/v1/documents/:id`. Returns void; the response body is
 * ignored. Spec §6.4. Idempotent: the API answers `204` for an
 * already-deleted document too.
 */
export async function documentsDelete(
	ctx: SdkContext,
	id: string,
	options?: DocumentsRequestOptions,
): Promise<void> {
	await ctx.delete(`/v1/documents/${encodeURIComponent(id)}`, options?.signal);
}

/**
 * Implementation of `client.documents.proof`. Wired by
 * `createDocumentsNamespace`.
 *
 * GETs `/v1/documents/:id/proof` and returns `{ proof, jws }` as the API
 * sends it. The signature is not verified here.
 */
export async function documentsProof(
	ctx: SdkContext,
	id: string,
	options?: DocumentsRequestOptions,
): Promise<DocumentProofResult> {
	const response = await ctx.get(`/v1/documents/${encodeURIComponent(id)}/proof`, options?.signal);
	return (await ctx.json(response)) as DocumentProofResult;
}

/**
 * Implementation of `client.documents.verify`. Wired by
 * `createDocumentsNamespace`.
 *
 * POSTs `{ sha256 }` to `/v1/integrity/verify` and returns `{ matches }`.
 * The hash is not validated here: the API answers `400 VALIDATION_ERROR`.
 */
export async function documentsVerify(
	ctx: SdkContext,
	sha256: string,
	options?: DocumentsRequestOptions,
): Promise<VerifyResult> {
	const response = await ctx.post('/v1/integrity/verify', { sha256 }, options?.signal);
	return (await ctx.json(response)) as VerifyResult;
}

/**
 * Implementation of `client.documents.verifyBytes`. Wired by
 * `createDocumentsNamespace`.
 *
 * Hashes `bytes` locally with SHA-256 and calls `documentsVerify`; the bytes
 * are never sent.
 */
export async function documentsVerifyBytes(
	ctx: SdkContext,
	bytes: Uint8Array | ArrayBuffer,
	options?: DocumentsRequestOptions,
): Promise<VerifyResult> {
	return documentsVerify(ctx, await sha256Hex(bytes), options);
}

/**
 * Build the object exposed as `client.documents`. Each method captures the
 * provided `ctx` and forwards to the corresponding free function.
 *
 * @internal
 */
export function createDocumentsNamespace(ctx: SdkContext): DocumentsNamespace {
	return {
		get: (id, options) => documentsGet(ctx, id, options),
		preview: (id, options) => documentsPreview(ctx, id, options),
		thumbnails: (id, options, requestOptions) =>
			documentsThumbnails(ctx, id, options, requestOptions),
		delete: (id, options) => documentsDelete(ctx, id, options),
		proof: (id, options) => documentsProof(ctx, id, options),
		verify: (sha256, options) => documentsVerify(ctx, sha256, options),
		verifyBytes: (bytes, options) => documentsVerifyBytes(ctx, bytes, options),
	};
}
