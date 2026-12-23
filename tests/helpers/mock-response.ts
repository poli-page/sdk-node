// How a contract case's mock response is turned into what the SDK receives, for every test
// that answers with the contract's own responses.

export interface MockResponse {
	status: number;
	headers?: Readonly<Record<string, string>>;
	json?: unknown;
	text?: string;
	base64?: string;
}

/** `{{mock}}` is the mock's origin, `{{httpDate+N}}` the HTTP-date N seconds from now. */
export function substitute(value: unknown, mock: string): unknown {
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

/** The body of `step`, or `undefined` when it has none. */
export function responseBody(step: MockResponse, origin: string): string | Buffer | undefined {
	if (step.json !== undefined) return JSON.stringify(substitute(step.json, origin));
	if (step.text !== undefined) return step.text;
	if (step.base64 !== undefined) return Buffer.from(step.base64, 'base64');
	return undefined;
}
