/** @internal */
type SdkInternalCode =
	| 'invalid_options'
	| 'network_error'
	| 'timeout'
	| 'aborted'
	| 'invalid_response'
	| 'io_error';

/** @internal */
type ApiCode =
	// auth
	| 'MISSING_API_KEY'
	| 'INVALID_API_KEY'
	| 'API_KEY_EXPIRED'
	| 'SESSION_EXPIRED'
	| 'ACCOUNT_DELETION_SCHEDULED'
	| 'MFA_ENROLMENT_REQUIRED'
	| 'NOT_A_MEMBER'
	| 'CLIENT_VERSION_UNSUPPORTED'
	// organization / access
	| 'FORBIDDEN'
	| 'PROJECT_OUT_OF_SCOPE'
	| 'PROJECT_ROLE_REQUIRED'
	| 'PROJECT_ACCESS_REQUIRES_PRO'
	| 'ORGANIZATION_CANCELLED'
	| 'ORGANIZATION_PURGED'
	| 'ORGANIZATION_PAYMENT_GRACE'
	| 'ORGANIZATION_MIGRATING'
	| 'ENVIRONMENT_PROTECTED'
	| 'THUMBNAILS_NOT_AVAILABLE'
	// not found / gone
	| 'NOT_FOUND'
	| 'PROJECT_NOT_FOUND'
	| 'PROJECT_NOT_IN_ENVIRONMENT'
	| 'UPLOAD_NOT_FOUND'
	| 'TEMPLATE_NOT_FOUND'
	| 'DOCUMENT_NOT_FOUND'
	| 'DOCUMENT_GONE'
	| 'PROOF_NOT_AVAILABLE'
	// validation
	| 'VALIDATION_ERROR'
	| 'MISSING_DATA'
	| 'MISSING_TEMPLATE_SLUG'
	| 'MISSING_ORG_CONTEXT'
	| 'PROJECT_REQUIRED_FOR_DOCUMENT'
	| 'ENVIRONMENT_MISMATCH'
	| 'EMPTY_DOCUMENT'
	| 'TEMPLATE_ERROR'
	| 'TEMPLATE_UNSAFE'
	| 'RENDER_BODY_TOO_LARGE'
	| 'DOCUMENT_TOO_LARGE'
	| 'PROJECT_TOO_LARGE'
	| 'UPLOAD_CHECKSUM_MISMATCH'
	| 'UPLOAD_FILE_MISSING'
	// rate / quota
	| 'QUOTA_EXCEEDED'
	| 'OVERAGE_CAP_EXCEEDED'
	| 'RATE_LIMIT_EXCEEDED'
	// server
	| 'INTERNAL_ERROR'
	| 'STORAGE_ACCESS_DENIED'
	| 'PUBLISH_IN_PROGRESS'
	| 'RENDER_TIMEOUT'
	| 'PROOF_SIGNING_UNAVAILABLE';

/**
 * Known error codes raised by the SDK or returned by the API.
 * The `(string & {})` extension keeps autocomplete on known codes while
 * still accepting forward-compat codes the API may add in the future.
 */
export type PoliPageErrorCode = SdkInternalCode | 'DOWNLOAD_FAILED' | ApiCode | (string & {});

/**
 * Codes that are never retried although their status is (a 429 or a 5xx): the quota codes
 * last until the monthly reset, and `STORAGE_ACCESS_DENIED` until the customer restores its
 * bucket role, so waiting and trying again cannot help.
 *
 * @internal
 */
const NON_RETRYABLE_CODES: readonly string[] = [
	'QUOTA_EXCEEDED',
	'OVERAGE_CAP_EXCEEDED',
	'STORAGE_ACCESS_DENIED',
];

/**
 * SDK codes that are never retried: a 2xx answer whose body is not JSON comes from something
 * between the SDK and the API (a proxy, a captive portal) and answers the same way again, and
 * a file that cannot be written or read stays so.
 *
 * @internal
 */
const NON_RETRYABLE_SDK_CODES: readonly string[] = ['aborted', 'invalid_response', 'io_error'];

/**
 * Single error type for everything raised by the SDK: API errors,
 * network failures, timeouts, caller cancellation, download failures,
 * invalid responses (`invalid_response`), file write and read failures
 * (`io_error`) and constructor validation failures.
 *
 * @example
 * ```ts
 * import { PoliPage, PoliPageError } from '@poli-page/sdk';
 *
 * try {
 *   await client.render.pdf({ project: 'billing', template: 'invoice', data: { ... } });
 * } catch (err) {
 *   if (err instanceof PoliPageError) {
 *     if (err.isAuthError())      return refreshCredentials();
 *     if (err.isRateLimitError()) return queueForLater();
 *     console.error(err.code, err.status, err.requestId);
 *   }
 *   throw err;
 * }
 * ```
 */
export class PoliPageError extends Error {
	readonly code: PoliPageErrorCode;
	readonly status?: number;
	readonly requestId?: string;

	/**
	 * @param message - Human-readable description of what went wrong.
	 * @param code - The error code, one of `PoliPageErrorCode`.
	 * @param status - The HTTP status of the response, when the error came from one.
	 * @param requestId - The `x-request-id` of the failed request, to quote to support.
	 * @param options - `cause`: the underlying error (for example the `fetch` failure behind a
	 *   `network_error`), kept for debugging; the message stays the documented one.
	 */
	constructor(
		message: string,
		code: PoliPageErrorCode,
		status?: number,
		requestId?: string,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.name = 'PoliPageError';
		this.code = code;
		this.status = status;
		this.requestId = requestId;
	}

	/**
	 * `true` for HTTP 401 / 403 — invalid, missing, or unauthorized API key.
	 *
	 * @example
	 * ```ts
	 * if (err.isAuthError()) {
	 *   await refreshCredentials();
	 * }
	 * ```
	 */
	isAuthError(): boolean {
		return this.status === 401 || this.status === 403;
	}

	/**
	 * `true` for HTTP 429 — too many requests. For `RATE_LIMIT_EXCEEDED` the
	 * SDK has already retried up to `maxRetries` times before surfacing this;
	 * back off further at the caller level if you see it. `QUOTA_EXCEEDED` and
	 * `OVERAGE_CAP_EXCEEDED` are surfaced at once, without retries.
	 *
	 * @example
	 * ```ts
	 * if (err.isRateLimitError()) {
	 *   await sleep(60_000);
	 * }
	 * ```
	 */
	isRateLimitError(): boolean {
		return this.status === 429;
	}

	/**
	 * `true` for HTTP 400 — request payload failed validation
	 * (missing data, unknown field, template error, etc.).
	 *
	 * @example
	 * ```ts
	 * if (err.isValidationError()) {
	 *   console.error('Bad input:', err.code, err.message);
	 * }
	 * ```
	 */
	isValidationError(): boolean {
		return this.status === 400;
	}

	/**
	 * `true` for transport-level failures: DNS errors, connection refused,
	 * TLS failures (`code: 'network_error'`) or per-request timeouts
	 * (`code: 'timeout'`). No `status` is set in these cases.
	 *
	 * @example
	 * ```ts
	 * if (err.isNetworkError()) {
	 *   metrics.increment('poli.network_error');
	 * }
	 * ```
	 */
	isNetworkError(): boolean {
		return this.code === 'network_error' || this.code === 'timeout';
	}

	/**
	 * `true` if the SDK considers this error retryable (5xx, 429, network,
	 * timeout). Caller-aborted requests (`code: 'aborted'`), `invalid_response` and
	 * `io_error` are never retryable, and neither are `QUOTA_EXCEEDED`, `OVERAGE_CAP_EXCEEDED` (429) and
	 * `STORAGE_ACCESS_DENIED` (502): retrying cannot help until the quota resets
	 * or the bucket access is restored. `DOWNLOAD_FAILED` is never retryable either,
	 * whatever the storage status.
	 *
	 * The SDK already retries internally up to `maxRetries`; this predicate is
	 * mostly useful when an outer queue / scheduler decides whether to re-enqueue.
	 *
	 * @example
	 * ```ts
	 * if (err.isRetryable()) {
	 *   queue.requeue(job);
	 * }
	 * ```
	 */
	isRetryable(): boolean {
		if (NON_RETRYABLE_SDK_CODES.includes(this.code)) return false;
		if (NON_RETRYABLE_CODES.includes(this.code)) return false;
		// A failed download is never retried, whatever the storage status.
		if (this.code === 'DOWNLOAD_FAILED') return false;
		if (this.isNetworkError()) return true;
		if (this.status !== undefined && this.status >= 500) return true;
		if (this.status === 429) return true;
		return false;
	}

	/**
	 * Canonical wire payload for framework integrations: exactly the keys
	 * `{ code, message, status, requestId }`, the HTTP body an integration
	 * answers with. `status` is 503 for connection failures
	 * (`code: 'network_error'`), 504 for timeouts, 502 for `invalid_response`
	 * (whose own status is the API's 2xx, which an integration must not answer
	 * an error with), and the API status otherwise; `status` and `requestId`
	 * are `null` when unknown. The `status` property on the error itself stays
	 * unchanged, so callers reading `err.status` still see the real status.
	 */
	toPayload(): {
		code: PoliPageErrorCode;
		message: string;
		status: number | null;
		requestId: string | null;
	} {
		let status: number | null = this.status ?? null;
		if (this.code === 'invalid_response') status = 502;
		else if (status === null) {
			if (this.code === 'timeout') status = 504;
			else if (this.code === 'network_error') status = 503;
		}
		return {
			code: this.code,
			message: this.message,
			status,
			requestId: this.requestId ?? null,
		};
	}
}
