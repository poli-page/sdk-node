/**
 * @poli-page/sdk — Cloudflare Workers demo
 *
 * Proves the SDK's main entry is truly isomorphic — no `node:*` imports,
 * runs unmodified on Workers, Vercel Edge, Deno, and Bun. No `renderToFile`
 * call: edge runtimes have no filesystem.
 *
 * GET / answers the shared Poli Page demo page (`public/poli-demo/`), which
 * reads GET /demo-manifest.json (`public/`) and calls the routes below. Both
 * come from Wrangler's `[assets]` binding (`env.ASSETS`).
 *
 * The demo contract routes run one SDK call each (see `routeDemo`). They are
 * unauthenticated, so they answer only when `env.DEMO_ROUTES` is `1`:
 *   GET /render/pdf, GET /render/stream, GET /render/preview, POST /documents,
 *   GET /documents/{id}, GET /documents/{id}/preview,
 *   GET /documents/{id}/thumbnails?shortSide=&format=,
 *   GET /documents/{id}/proof, GET /documents/{id}/verify,
 *   DELETE /documents/{id}, GET /me.
 * The render routes take optional `project`, `template` and `name` query
 * parameters (default getting-started / welcome / SDK Demo).
 *
 * GET /errors/not-found runs the `not-found` step and answers with the
 * caught error's `toPayload()` body and status (404 TEMPLATE_NOT_FOUND); any
 * other outcome answers 500 and names it.
 *
 * Each `code` of `public/demo-manifest.json` is a line of the handlers below,
 * copied verbatim; `worker.test.mjs` checks it.
 *
 * Run locally:
 *   npm run dev                # predev prompts for the API key if needed
 *   open http://localhost:8787 # in a browser
 */

import { PoliPage, PoliPageError } from '@poli-page/sdk';

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.pathname === '/') return env.ASSETS.fetch(new Request(new URL('/poli-demo/index.html', url)));
		if (url.pathname === '/demo-manifest.json') return env.ASSETS.fetch(request);

		// The contract routes act on any document id and render any template
		// under the deployer's key with no authentication, so they answer
		// only when the deployment opts in (`DEMO_ROUTES=1`, which
		// `npm run dev` sets). `/errors/not-found` takes no input and stays on.
		if (env.DEMO_ROUTES !== '1' && url.pathname !== '/errors/not-found') {
			return new Response('not found', { status: 404 });
		}
		const client = new PoliPage({
			apiKey: env.POLI_PAGE_API_KEY,
			baseUrl: env.POLI_PAGE_BASE_URL,
		});
		return routeDemo(client, request.method, url);
	},
};

// ─────────────────────────────────────────────────────────────────────────────
// Demo contract routes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The demo contract: one route per SDK call of the report, so the demo page
 * can run each step alone. PDFs answer `application/pdf`, descriptors and
 * lists JSON, delete 204. An SDK error answers its `toPayload()` body and
 * status; any other path or method answers 404.
 */
async function routeDemo(client, method, url) {
	const { pathname, searchParams } = url;
	const documentRoute = pathname.match(/^\/documents\/([^/]+)(\/preview|\/thumbnails|\/proof|\/verify)?$/);
	const id = documentRoute && safeDecode(documentRoute[1]);
	if (documentRoute && id === null) return new Response('not found', { status: 404 });
	const sub = documentRoute?.[2];

	try {
		if (method === 'GET' && pathname === '/errors/not-found') return await notFoundResponse(client);
		if (method === 'GET' && pathname === '/render/pdf') {
			return pdfResponse(await client.render.pdf(demoInput(searchParams)));
		}
		if (method === 'GET' && pathname === '/render/stream') {
			return pdfResponse(await client.render.pdfStream(demoInput(searchParams)));
		}
		if (method === 'GET' && pathname === '/render/preview') {
			const { html } = await client.render.preview(demoInput(searchParams));
			return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
		}
		if (method === 'GET' && pathname === '/me') return Response.json(await client.auth.whoami());
		if (method === 'POST' && pathname === '/documents') {
			const document = await client.render.document(demoInput(searchParams));
			return Response.json({ id: document.documentId, ...document });
		}
		if (method === 'GET' && documentRoute && !sub) return Response.json(await client.documents.get(id));
		if (method === 'GET' && sub === '/preview') return Response.json(await client.documents.preview(id));
		if (method === 'GET' && sub === '/thumbnails') {
			return Response.json(await client.documents.thumbnails(id, thumbnailOptions(searchParams)));
		}
		if (method === 'GET' && sub === '/proof') return Response.json(await client.documents.proof(id));
		if (method === 'GET' && sub === '/verify') {
			const { sha256 } = await client.documents.get(id);
			if (sha256 === null) return new Response('no SHA-256 was recorded for this document', { status: 404 });
			return Response.json(await client.documents.verify(sha256));
		}
		if (method === 'DELETE' && documentRoute && !sub) {
			await client.documents.delete(id);
			return new Response(null, { status: 204 });
		}
	} catch (err) {
		if (!(err instanceof PoliPageError)) throw err;
		const payload = err.toPayload();
		return Response.json(payload, { status: payload.status ?? 500 });
	}
	return new Response('not found', { status: 404 });
}

/**
 * The render input: `project`, `template` and `name` (into `data.name`) from
 * the query, each defaulting to the sandbox's getting-started/welcome.
 * getting-started/welcome is published into every organization's sandbox
 * environment when the organization is created.
 */
function demoInput(searchParams) {
	return {
		project: searchParams.get('project') || 'getting-started',
		template: searchParams.get('template') || 'welcome',
		data: { name: searchParams.get('name') || 'SDK Demo' },
	};
}

/** A path segment decoded, or null when its percent-escape is malformed. */
function safeDecode(segment) {
	try {
		return decodeURIComponent(segment);
	} catch {
		return null;
	}
}

/** `shortSide` and `format` from the query; an unset or empty one is left to the API default. */
function thumbnailOptions(searchParams) {
	const options = {};
	if (searchParams.get('shortSide')) options.shortSide = Number(searchParams.get('shortSide'));
	if (searchParams.get('format')) options.format = searchParams.get('format');
	return options;
}

function pdfResponse(body) {
	return new Response(body, { headers: { 'content-type': 'application/pdf' } });
}

/** The `not-found` step alone: the caught error's payload and status, else 500. */
async function notFoundResponse(client) {
	try {
		await renderNotFound(client);
	} catch (err) {
		if (isTemplateNotFound(err)) return Response.json(err.toPayload(), { status: 404 });
		if (!(err instanceof PoliPageError)) throw err;
		return new Response(`unexpected: expected 404 TEMPLATE_NOT_FOUND, got ${err.status ?? '(no status)'} ${err.code}`, { status: 500 });
	}
	return new Response('unexpected: rendering a template that does not exist succeeded', { status: 500 });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The `not-found` step, identical in every Poli Page SDK demo: a template
 * that does not exist, which the API answers with 404 TEMPLATE_NOT_FOUND.
 */
function renderNotFound(client) {
	return client.render.pdf({ project: 'getting-started', template: 'does-not-exist', data: {} });
}

/** True for the error the `not-found` step expects: 404 TEMPLATE_NOT_FOUND. */
function isTemplateNotFound(err) {
	return err instanceof PoliPageError && err.code === 'TEMPLATE_NOT_FOUND' && err.status === 404;
}
