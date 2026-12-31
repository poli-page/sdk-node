# Cloudflare Workers demo

Exercises every public method of the SDK from inside a Cloudflare Worker and shows them on the shared Poli Page demo page: pick a call, edit its fields, run it, and see the code of its handler and the result. The worker has **no `nodejs_compat` flag** — every API the SDK touches (`fetch`, `ReadableStream`, `AbortSignal`, `globalThis.crypto`) is part of the Web Platform standard, so the same code runs on Workers, Vercel Edge, Deno Deploy, and Bun without changes.

The page is the vendored kit in `public/poli-demo/` (stamped by `STAMP.json`, never edited here). The worker answers `GET /` with it and `GET /demo-manifest.json` with `public/demo-manifest.json`, through Wrangler's `[assets]` binding. The manifest lists the calls: the package and version, the docs URL, and for each call its route and its `code`, a line of the handler in `worker.mjs` copied verbatim. The document calls stay locked ("Needs a stored document") until you store one. There is no `renderToFile` call: edge runtimes have no filesystem.

`GET /errors/not-found` runs the `not-found` step: a deliberate `404 TEMPLATE_NOT_FOUND` (template `does-not-exist`), answered with the caught error's `toPayload()` body (`code`, `message`, `status`, `requestId`) and status `404`. Any other outcome (another error, or no error) answers `500` and names it.

One route per SDK call, for the demo page to call:

| Route | SDK call | Answer |
|---|---|---|
| `GET /render/pdf` | `render.pdf()` | `application/pdf` |
| `GET /render/stream` | `render.pdfStream()` | `application/pdf` |
| `GET /render/preview` | `render.preview()` | the preview, `text/html` |
| `POST /documents` | `render.document()` | descriptor plus `id` (its `documentId`, the field the page reads), JSON |
| `GET /documents/{id}` | `documents.get(id)` | descriptor, JSON |
| `GET /documents/{id}/preview` | `documents.preview(id)` | `{ html, pageCount }`, JSON |
| `GET /documents/{id}/thumbnails?shortSide=&format=` | `documents.thumbnails(id, { shortSide, format })` | thumbnails, JSON |
| `GET /documents/{id}/proof` | `documents.proof(id)` | `{ proof, jws }`, JSON |
| `GET /documents/{id}/verify` | `documents.verify(sha256)`, with the `sha256` of `documents.get(id)` | `{ matches }`, JSON |
| `DELETE /documents/{id}` | `documents.delete(id)` | `204` |
| `GET /me` | `auth.whoami()` | the identity of the API key, JSON |

These routes have no authentication: they read and delete any document and render any template the API key can reach. They answer `404` unless the Worker has `DEMO_ROUTES=1` (`npm run dev` sets it locally; a deployment leaves it off). `/errors/not-found` and `/` stay on.

The render routes take optional `project`, `template` and `name` (into `data.name`) query parameters, defaulting to `getting-started`, `welcome` and `SDK Demo`: `GET /render/pdf?template=does-not-exist` answers the `404 TEMPLATE_NOT_FOUND` payload. An SDK error answers its `toPayload()` body and status.

## Run

```bash
cd demo/edge/cloudflare-worker
npm install
npm run dev
```

That single command:
1. Resolves `POLI_PAGE_API_KEY` from `process.env` or `.env` at the SDK repo root. Prompts on first run and saves the answer to `.env` so the next run is silent.
2. Starts `wrangler dev` on `localhost:8787`, passing the key as a CLI binding (`--var POLI_PAGE_API_KEY:…`). There's no `.dev.vars` file in this project — the key resolution lives in `demo/_shared.mjs`, shared with the Node demos.
3. Auto-opens the demo page in your default browser as soon as the worker is ready.

The fact that `wrangler dev` boots without a `nodejs_compat` warning is the proof that the SDK is genuinely isomorphic.

## Test

```bash
npm run build:esm                   # from the SDK repo root
npm --prefix demo/edge/cloudflare-worker install
npm --prefix demo/edge/cloudflare-worker test
```

The test runs the real SDK against a stubbed `fetch`. It also checks that every manifest `code` appears verbatim in `worker.mjs`, that the manifest `version` is the SDK's, and that every file of `public/poli-demo/` matches `STAMP.json`.

CI does not run it yet, so run it by hand after changing `worker.mjs` or the SDK surface the demo routes use (`toPayload()`, the thumbnails request, `preview`). CI's root vitest suite does check that the manifest lists every demo route of the API contract.

## Deploy (optional)

```bash
wrangler secret put POLI_PAGE_API_KEY
npm run deploy
```

Use a sandbox key. The contract routes stay off on a deployment (they answer `404`): set `DEMO_ROUTES=1` (`wrangler deploy --var DEMO_ROUTES:1`) only on a throwaway one, since they are public and act on the key's account.
