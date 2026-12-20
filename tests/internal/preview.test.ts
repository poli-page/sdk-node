import { describe, it, expect } from 'vitest';
import { readPreview } from '../../src/internal/preview.js';

describe('readPreview', () => {
	it.each([
		['a count', '4', 4],
		['no header', undefined, 0],
		['a header that is not a number', 'many', 0],
	])('takes the page count from the X-Document-Page-Count header: %s', async (_name, header, pageCount) => {
		const response = new Response('<p>x</p>', {
			headers: {
				'Content-Type': 'text/html; charset=utf-8',
				...(header === undefined ? {} : { 'X-Document-Page-Count': header }),
			},
		});
		expect(await readPreview(response)).toEqual({ html: '<p>x</p>', pageCount });
	});
});
