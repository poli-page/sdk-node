/**
 * `bytes` as WebCrypto takes them. WebCrypto refuses a view over a
 * `SharedArrayBuffer`, so such a view is copied into its own `ArrayBuffer`;
 * anything else is passed as is.
 */
function bufferSource(bytes: Uint8Array | ArrayBuffer): Uint8Array<ArrayBuffer> | ArrayBuffer {
	if (!ArrayBuffer.isView(bytes)) return bytes;
	return bytes.buffer instanceof ArrayBuffer
		? (bytes as Uint8Array<ArrayBuffer>)
		: new Uint8Array(bytes);
}

/**
 * SHA-256 of `bytes` as 64 lowercase hex characters. Isomorphic: WebCrypto
 * (`globalThis.crypto.subtle`), so it runs on Node and on edge runtimes. A
 * `Uint8Array` is hashed over its own view only, not its whole buffer.
 *
 * @internal
 */
export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bufferSource(bytes));
	let hex = '';
	for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0');
	return hex;
}
