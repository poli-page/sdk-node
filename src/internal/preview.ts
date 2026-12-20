import type { DocumentPreviewResult } from '../types.js';

/**
 * The preview answers `text/html` directly (not a JSON envelope) and gives
 * the page count in the `X-Document-Page-Count` response header: assemble
 * the `{ html, pageCount }` envelope here. A missing or malformed header is
 * a page count of 0.
 *
 * @internal
 */
export async function readPreview(response: Response): Promise<DocumentPreviewResult> {
	const html = await response.text();
	const raw = response.headers.get('X-Document-Page-Count');
	const parsed = raw !== null ? Number.parseInt(raw, 10) : Number.NaN;
	const pageCount = Number.isFinite(parsed) ? parsed : 0;
	return { html, pageCount };
}
