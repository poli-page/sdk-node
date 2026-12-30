import { expectTypeOf, test } from 'vitest';
import type {
	RenderInput,
	RenderMetadata,
	DocumentPreviewResult,
	DocumentDescriptor,
	Identity,
	IdentityAuth,
	IdentityKey,
	IdentityOrg,
	Thumbnail,
	ThumbnailOptions,
} from '../src/types.js';
import type * as Sdk from '../src/index.js';
import { PoliPage, type PoliPageErrorCode } from '../src/index.js';

test('RenderInput requires project, template and data', () => {
	expectTypeOf<{ project: string; template: string; data: Record<string, unknown> }>().toMatchTypeOf<RenderInput>();
	expectTypeOf<{ template: string; data: Record<string, unknown> }>().not.toMatchTypeOf<RenderInput>();
});

test('RenderInput is the only render input type exported', () => {
	expectTypeOf<Sdk.RenderInput>().toEqualTypeOf<RenderInput>();
	// @ts-expect-error — ProjectModeInput was renamed RenderInput
	void expectTypeOf<Sdk.ProjectModeInput>();
	// @ts-expect-error — inline mode was removed with inline-HTML rendering
	void expectTypeOf<Sdk.InlineModeInput>();
	// @ts-expect-error — render.preview returns DocumentPreviewResult: there is no PreviewResult type
	void expectTypeOf<Sdk.PreviewResult>();
});

test('render methods reject a version at compile time', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — versions were removed; a render uses the copy published in the key's environment
	void c.render.pdf({ project: 'billing', template: 'invoice', version: '1.0.0', data: {} });
	// @ts-expect-error — versions were removed
	void c.render.pdfStream({ project: 'billing', template: 'invoice', version: '1.0.0', data: {} });
	// @ts-expect-error — versions were removed
	void c.render.document({ project: 'billing', template: 'invoice', version: '1.0.0', data: {} });
});

test('render methods reject inline HTML (no project) at compile time', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — inline-HTML rendering was removed
	void c.render.pdf({ template: '<p>x</p>', data: {} });
	// @ts-expect-error — inline-HTML rendering was removed
	void c.render.pdfStream({ template: '<p>x</p>', data: {} });
	// @ts-expect-error — inline-HTML rendering was removed
	void c.render.document({ template: '<p>x</p>', data: {} });
	void c.render.pdf({ project: 'billing', template: 'invoice', data: {} });
});

test('render.preview takes a RenderInput and returns Promise<DocumentPreviewResult>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.render.preview).parameters.toEqualTypeOf<[RenderInput]>();
	expectTypeOf(c.render.preview).returns.resolves.toEqualTypeOf<DocumentPreviewResult>();
	// @ts-expect-error — inline-HTML rendering was removed
	void c.render.preview({ template: '<p>x</p>', data: {} });
});

test('auth.whoami returns Promise<Identity>, whose key and org may be null', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.auth.whoami).returns.resolves.toEqualTypeOf<Identity>();
	expectTypeOf<Identity['key']>().toEqualTypeOf<IdentityKey | null>();
	expectTypeOf<Identity['org']>().toEqualTypeOf<IdentityOrg | null>();
	expectTypeOf<Identity['auth']>().toEqualTypeOf<IdentityAuth>();
});

test('render.pdf returns Promise<Uint8Array>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.render.pdf).returns.resolves.toEqualTypeOf<Uint8Array>();
});

test('RenderMetadata accepts string, number, boolean values', () => {
	expectTypeOf<{ a: string; b: number; c: boolean }>().toMatchTypeOf<RenderMetadata>();
});

test('RenderMetadata rejects nested objects', () => {
	expectTypeOf<{ nested: { k: string } }>().not.toMatchTypeOf<RenderMetadata>();
});

test('RenderMetadata rejects arrays', () => {
	expectTypeOf<{ tags: string[] }>().not.toMatchTypeOf<RenderMetadata>();
});

test('RenderInput has optional metadata field', () => {
	expectTypeOf<RenderInput['metadata']>().toEqualTypeOf<RenderMetadata | undefined>();
});

test('render.pdfStream returns Promise<ReadableStream<Uint8Array>>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.render.pdfStream).returns.resolves.toEqualTypeOf<ReadableStream<Uint8Array>>();
});

test('client.render is not directly callable', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — client.render is a namespace object, not a function
	void c.render({ template: '<p>x</p>', data: {} });
});

test('client.thumbnails has been removed', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — inline thumbnails retired in v1.3; use documents.thumbnails (N2)
	void c.thumbnails({ template: '<p>x</p>', data: {} }, { shortSide: 400 });
});

test('client.renderStream has been removed', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — replaced by render.pdfStream
	void c.renderStream({ template: '<p>x</p>', data: {} });
});

test('client.preview (flat) has been removed', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — removed with the authenticated preview
	void c.preview({ template: '<p>x</p>', data: {} });
});

test('render.document returns Promise<DocumentDescriptor>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.render.document).returns.resolves.toMatchTypeOf<DocumentDescriptor>();
});

test('DocumentDescriptor.downloadPdf returns Promise<Uint8Array>', () => {
	expectTypeOf<DocumentDescriptor['downloadPdf']>().returns.toEqualTypeOf<Promise<Uint8Array>>();
});

test('DocumentDescriptor.metadata is RenderMetadata (always present)', () => {
	expectTypeOf<DocumentDescriptor['metadata']>().toEqualTypeOf<RenderMetadata>();
});

test('DocumentDescriptor.environment is any environment name', () => {
	expectTypeOf<DocumentDescriptor['environment']>().toEqualTypeOf<string>();
});

test('DocumentDescriptor.sha256 is a string or null', () => {
	expectTypeOf<DocumentDescriptor['sha256']>().toEqualTypeOf<string | null>();
});

test('DocumentDescriptor.deleteAfter is a string or null, storage an open DocumentStorage or null', () => {
	expectTypeOf<DocumentDescriptor['deleteAfter']>().toEqualTypeOf<string | null>();
	expectTypeOf<DocumentDescriptor['storage']>().toEqualTypeOf<Sdk.DocumentStorage | null>();
	expectTypeOf<'ephemeral'>().toExtend<Sdk.DocumentStorage>();
	expectTypeOf<'permanent'>().toExtend<Sdk.DocumentStorage>();
	expectTypeOf<'archival'>().toExtend<Sdk.DocumentStorage>();
});

test('client.documents.proof returns Promise<DocumentProofResult>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.documents.proof).returns.resolves.toEqualTypeOf<Sdk.DocumentProofResult>();
	expectTypeOf<Sdk.DocumentProofResult['jws']>().toEqualTypeOf<string>();
	expectTypeOf<Sdk.DocumentProof['document']>().toEqualTypeOf<Sdk.DocumentProofDocument>();
	expectTypeOf<Sdk.DocumentProof['hashes']>().toEqualTypeOf<Sdk.DocumentProofHashes>();
	expectTypeOf<Sdk.DocumentProof['engineVersion']>().toEqualTypeOf<string | null>();
	expectTypeOf<Sdk.DocumentProof['type']>().toEqualTypeOf<string>();
	expectTypeOf<Sdk.DocumentProof['version']>().toEqualTypeOf<number>();
	expectTypeOf<Sdk.DocumentProofDocument['state']>().toEqualTypeOf<string>();
	expectTypeOf<Sdk.DocumentProofHashes['dataSha256']>().toEqualTypeOf<string | null>();
});

test('client.documents.verify and verifyBytes return Promise<VerifyResult>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.documents.verify).returns.resolves.toEqualTypeOf<Sdk.VerifyResult>();
	expectTypeOf(c.documents.verifyBytes).returns.resolves.toEqualTypeOf<Sdk.VerifyResult>();
	expectTypeOf<Sdk.VerifyResult['matches']>().toEqualTypeOf<Sdk.IntegrityMatch[]>();
	expectTypeOf<Sdk.IntegrityMatch['state']>().toEqualTypeOf<string>();
	void c.documents.verifyBytes(new Uint8Array(0));
	void c.documents.verifyBytes(new ArrayBuffer(0));
});

test('DocumentDescriptor.diagnostics is an optional list of Diagnostic with an open kind', () => {
	expectTypeOf<DocumentDescriptor['diagnostics']>().toEqualTypeOf<Sdk.Diagnostic[] | undefined>();
	expectTypeOf<Sdk.Diagnostic>().toEqualTypeOf<{
		kind: string;
		message: string;
		elementId?: string;
		path?: string;
	}>();
});

test('DocumentDescriptor has no version', () => {
	expectTypeOf<DocumentDescriptor>().not.toHaveProperty('version');
});

test('client.documents.get returns Promise<DocumentDescriptor>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.documents.get).returns.resolves.toMatchTypeOf<DocumentDescriptor>();
});

test('client.documents.preview returns DocumentPreviewResult (pageCount, not totalPages)', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.documents.preview).returns.resolves.toMatchTypeOf<DocumentPreviewResult>();
	expectTypeOf(c.documents.preview).returns.resolves.toMatchTypeOf<{
		html: string;
		pageCount: number;
	}>();
});

test('client.documents.thumbnails options are all optional', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	void c.documents.thumbnails('doc_id');
	void c.documents.thumbnails('doc_id', {});
	void c.documents.thumbnails('doc_id', { shortSide: 320 });
	void c.documents.thumbnails('doc_id', { format: 'webp' });
	expectTypeOf<ThumbnailOptions['format']>().toEqualTypeOf<'jpeg' | 'webp' | 'png' | undefined>();
});

test('ThumbnailOptions has no page (singular) — only pages (plural)', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	// @ts-expect-error — `page` (singular) was retired; use `pages: [N]`
	void c.documents.thumbnails('doc_id', { shortSide: 320, page: 1 });
	// Valid:
	void c.documents.thumbnails('doc_id', { shortSide: 320, pages: [1] });
});

test('client.documents.delete returns Promise<void>', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	expectTypeOf(c.documents.delete).returns.resolves.toEqualTypeOf<void>();
});

test('every documents method takes a last { signal } argument', () => {
	const c = new PoliPage({ apiKey: 'pp_sandbox_x' });
	const signal = new AbortController().signal;
	void c.documents.get('doc_id', { signal });
	void c.documents.preview('doc_id', { signal });
	void c.documents.thumbnails('doc_id', undefined, { signal });
	void c.documents.thumbnails('doc_id', { shortSide: 320 }, { signal });
	void c.documents.delete('doc_id', { signal });
	void c.documents.proof('doc_id', { signal });
	void c.documents.verify('0'.repeat(64), { signal });
	void c.documents.verifyBytes(new Uint8Array(0), { signal });
	expectTypeOf<Sdk.DocumentsRequestOptions>().toEqualTypeOf<{ signal?: AbortSignal }>();
});

test('Thumbnail and ThumbnailOptions are re-exported', () => {
	expectTypeOf<ThumbnailOptions>().toMatchTypeOf<{ shortSide?: number; width?: number }>();
	expectTypeOf<Thumbnail>().toMatchTypeOf<{ page: number; data: string }>();
});

/** The literal members of a `'A' | 'B' | (string & {})` union. */
type KnownCodes<T> = T extends string ? (string extends T ? never : T) : never;

test('PoliPageErrorCode knows exactly the SDK codes and the API codes', () => {
	expectTypeOf<KnownCodes<PoliPageErrorCode>>().toEqualTypeOf<
		// SDK
		| 'invalid_options'
		| 'network_error'
		| 'timeout'
		| 'aborted'
		| 'invalid_response'
		| 'io_error'
		| 'DOWNLOAD_FAILED'
		// API
		| 'MISSING_API_KEY'
		| 'INVALID_API_KEY'
		| 'API_KEY_EXPIRED'
		| 'ACCOUNT_DELETION_SCHEDULED'
		| 'ORGANIZATION_DELETION_SCHEDULED'
		| 'PROJECT_OUT_OF_SCOPE'
		| 'PROJECT_ROLE_REQUIRED'
		| 'PROJECT_ACCESS_REQUIRES_PRO'
		| 'ORGANIZATION_CANCELLED'
		| 'ORGANIZATION_PURGED'
		| 'ORGANIZATION_PAYMENT_GRACE'
		| 'ORGANIZATION_MIGRATING'
		| 'FORBIDDEN'
		| 'ENVIRONMENT_PROTECTED'
		| 'THUMBNAILS_NOT_AVAILABLE'
		| 'NOT_FOUND'
		| 'PROJECT_NOT_FOUND'
		| 'PROJECT_NOT_IN_ENVIRONMENT'
		| 'ENVIRONMENT_NOT_FOUND'
		| 'TEMPLATE_NOT_FOUND'
		| 'DOCUMENT_NOT_FOUND'
		| 'DOCUMENT_GONE'
		| 'PROOF_NOT_AVAILABLE'
		| 'VALIDATION_ERROR'
		| 'MISSING_DATA'
		| 'MISSING_TEMPLATE_SLUG'
		| 'PROJECT_REQUIRED_FOR_DOCUMENT'
		| 'ENVIRONMENT_MISMATCH'
		| 'EMPTY_DOCUMENT'
		| 'TEMPLATE_ERROR'
		| 'TEMPLATE_UNSAFE'
		| 'RENDER_BODY_TOO_LARGE'
		| 'DOCUMENT_TOO_LARGE'
		| 'UNSUPPORTED_FEATURE'
		| 'QUOTA_EXCEEDED'
		| 'OVERAGE_CAP_EXCEEDED'
		| 'RATE_LIMIT_EXCEEDED'
		| 'INTERNAL_ERROR'
		| 'STORAGE_ERROR'
		| 'TEMPLATE_HTML_MISSING'
		| 'STORAGE_ACCESS_DENIED'
		| 'PUBLISH_IN_PROGRESS'
		| 'RENDER_TIMEOUT'
		| 'PROOF_SIGNING_UNAVAILABLE'
	>();
});

test('PoliPageErrorCode still accepts any code the API returns', () => {
	expectTypeOf<'SOME_FUTURE_CODE'>().toMatchTypeOf<PoliPageErrorCode>();
});
