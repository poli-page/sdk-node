import { describe, it, expect } from 'vitest';
import { PoliPageError } from '../src/error.js';

describe('PoliPageError', () => {
	it('isAuthError() is true for status 401 and 403', () => {
		expect(new PoliPageError('m', 'INVALID_API_KEY', 401).isAuthError()).toBe(true);
		expect(new PoliPageError('m', 'FORBIDDEN', 403).isAuthError()).toBe(true);
		expect(new PoliPageError('m', 'NOT_FOUND', 404).isAuthError()).toBe(false);
		expect(new PoliPageError('m', 'network_error').isAuthError()).toBe(false);
	});

	it.each([
		['API_KEY_EXPIRED', 401],
		['PROJECT_OUT_OF_SCOPE', 403],
		['PROJECT_ROLE_REQUIRED', 403],
		['PROJECT_ACCESS_REQUIRES_PRO', 403],
	] as const)('%s (%i) is an auth error and is not retryable', (code, status) => {
		const err = new PoliPageError('m', code, status);
		expect(err.code).toBe(code);
		expect(err.isAuthError()).toBe(true);
		expect(err.isRetryable()).toBe(false);
	});

	it.each([
		['PROJECT_TOO_LARGE', 400],
		['UPLOAD_NOT_FOUND', 404],
		['UPLOAD_CHECKSUM_MISMATCH', 409],
		['UPLOAD_FILE_MISSING', 409],
	] as const)('%s (%i) keeps its code and is not retryable', (code, status) => {
		const err = new PoliPageError('m', code, status);
		expect(err.code).toBe(code);
		expect(err.isRetryable()).toBe(false);
	});

	it('isRateLimitError() is true for status 429', () => {
		expect(new PoliPageError('m', 'rate_limited', 429).isRateLimitError()).toBe(true);
		expect(new PoliPageError('m', 'INTERNAL_ERROR', 500).isRateLimitError()).toBe(false);
	});

	it('isValidationError() is true for status 400', () => {
		expect(new PoliPageError('m', 'VALIDATION_ERROR', 400).isValidationError()).toBe(true);
		expect(new PoliPageError('m', 'INVALID_API_KEY', 401).isValidationError()).toBe(false);
	});

	it('isNetworkError() is true for code "network_error" and "timeout"', () => {
		expect(new PoliPageError('m', 'network_error').isNetworkError()).toBe(true);
		expect(new PoliPageError('m', 'timeout').isNetworkError()).toBe(true);
		expect(new PoliPageError('m', 'aborted').isNetworkError()).toBe(false);
		expect(new PoliPageError('m', 'INTERNAL_ERROR', 500).isNetworkError()).toBe(false);
	});

	it('isRetryable() is true for 5xx, 429, network_error, timeout', () => {
		expect(new PoliPageError('m', 'INTERNAL_ERROR', 500).isRetryable()).toBe(true);
		expect(new PoliPageError('m', 'INTERNAL_ERROR', 502).isRetryable()).toBe(true);
		expect(new PoliPageError('m', 'rate_limited', 429).isRetryable()).toBe(true);
		expect(new PoliPageError('m', 'network_error').isRetryable()).toBe(true);
		expect(new PoliPageError('m', 'timeout').isRetryable()).toBe(true);
		expect(new PoliPageError('m', 'VALIDATION_ERROR', 400).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'aborted').isRetryable()).toBe(false);
	});

	it('isRetryable() is false for DOWNLOAD_FAILED whatever the storage status, true for a 503 API code', () => {
		expect(new PoliPageError('m', 'DOWNLOAD_FAILED', 503).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'DOWNLOAD_FAILED', 429).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'DOWNLOAD_FAILED').isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'PUBLISH_IN_PROGRESS', 503).isRetryable()).toBe(true);
	});

	it('isRetryable() is false for QUOTA_EXCEEDED, OVERAGE_CAP_EXCEEDED and STORAGE_ACCESS_DENIED', () => {
		expect(new PoliPageError('m', 'QUOTA_EXCEEDED', 429).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'OVERAGE_CAP_EXCEEDED', 429).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'STORAGE_ACCESS_DENIED', 502).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'RATE_LIMIT_EXCEEDED', 429).isRetryable()).toBe(true);
	});

	it('isRetryable() is false for invalid_response and io_error', () => {
		expect(new PoliPageError('m', 'invalid_response', 200).isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'io_error').isRetryable()).toBe(false);
		expect(new PoliPageError('m', 'aborted').isRetryable()).toBe(false);
	});

	it('keeps the underlying error as cause', () => {
		const cause = new TypeError('fetch failed');
		const err = new PoliPageError('Network request failed', 'network_error', undefined, undefined, {
			cause,
		});
		expect(err.cause).toBe(cause);
		expect(err.message).toBe('Network request failed');
	});

	it('preserves message, code, status, requestId fields', () => {
		const err = new PoliPageError('boom', 'INTERNAL_ERROR', 500, 'req_abc');
		expect(err.message).toBe('boom');
		expect(err.code).toBe('INTERNAL_ERROR');
		expect(err.status).toBe(500);
		expect(err.requestId).toBe('req_abc');
		expect(err).toBeInstanceOf(Error);
		expect(err).toBeInstanceOf(PoliPageError);
		expect(err.name).toBe('PoliPageError');
	});

	describe('toPayload', () => {
		it('uses API status for status-bearing exceptions', () => {
			const err = new PoliPageError('Forbidden', 'authentication_failed', 401, 'req_abc');
			expect(err.toPayload()).toEqual({
				code: 'authentication_failed',
				message: 'Forbidden',
				status: 401,
				requestId: 'req_abc',
			});
		});

		it('uses 503 for network_error', () => {
			const err = new PoliPageError('dns', 'network_error');
			expect(err.toPayload().status).toBe(503);
			expect(err.status).toBeUndefined();
		});

		it('uses 504 for timeout', () => {
			const err = new PoliPageError('slow', 'timeout');
			expect(err.toPayload().status).toBe(504);
			expect(err.status).toBeUndefined();
		});

		it('uses 502 for invalid_response and keeps the real 2xx on the error', () => {
			const err = new PoliPageError(
				'Invalid response: HTTP 200 body is not JSON',
				'invalid_response',
				200,
				'req_html',
			);
			expect(err.toPayload()).toEqual({
				code: 'invalid_response',
				message: 'Invalid response: HTTP 200 body is not JSON',
				status: 502,
				requestId: 'req_html',
			});
			expect(err.status).toBe(200);
		});

		it('has exactly the keys code, message, status and requestId, in that order', () => {
			const payloads = [
				new PoliPageError('m', 'TEMPLATE_NOT_FOUND', 404, 'req_1'),
				new PoliPageError('m', 'invalid_response', 200),
				new PoliPageError('m', 'io_error', undefined, undefined, { cause: new Error('x') }),
				new PoliPageError('m', 'network_error'),
			].map((err) => err.toPayload());
			for (const payload of payloads) {
				expect(Object.keys(payload)).toEqual(['code', 'message', 'status', 'requestId']);
			}
			expect(JSON.parse(JSON.stringify(payloads[2]))).toEqual({
				code: 'io_error',
				message: 'm',
				status: null,
				requestId: null,
			});
		});

		it('requestId is null when absent', () => {
			const err = new PoliPageError('dns', 'network_error');
			expect(err.toPayload().requestId).toBeNull();
		});

		it('status is null for bare error without status or transport code', () => {
			const err = new PoliPageError('cancelled', 'aborted');
			expect(err.toPayload().status).toBeNull();
		});
	});
});
