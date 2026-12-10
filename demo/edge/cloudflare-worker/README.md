# Cloudflare Workers demo

Exercises every public method of the SDK from inside a Cloudflare Worker and renders an HTML report with the results. The worker has **no `nodejs_compat` flag** — every API the SDK touches (`fetch`, `ReadableStream`, `AbortSignal`, `globalThis.crypto`) is part of the Web Platform standard, so the same code runs on Workers, Vercel Edge, Deno Deploy, and Bun without changes.

The report covers:

| Step | Method | What you see |
|---|---|---|
| 1 | `render.pdf()` | byte count + download link to the PDF |
| 2 | `render.pdfStream()` | byte count + download link |
| 3 | `renderToFile()` | **skipped** — Node-only helper, no filesystem on edge |
| 4 | `render.document()` | `documentId` + presigned PDF link |
| 5 | `documents.get(id)` | refreshed presigned URL + expiry |
| 6 | `documents.thumbnails(id)` | per-page PNG thumbnails (Starter+ tier; soft-skip on Free) |
| 7 | `documents.preview(id)` | inline iframe of the stored document's HTML |
| 8 | `documents.delete(id)` | soft-delete confirmation |
| 9 | `not-found` | a deliberate `404 TEMPLATE_NOT_FOUND` (template `does-not-exist`), caught and inspected |

`GET /errors/not-found` runs the `not-found` step alone and answers with the caught error's `toPayload()` body (`code`, `message`, `status`, `requestId`) and status `404`. Any other outcome (another error, or no error) answers `500` and names it.

The same steps are also routes, one SDK call each, for the demo page to call:

| Route | SDK call | Answer |
|---|---|---|
| `GET /render/pdf` | `render.pdf()` | `application/pdf` |
| `GET /render/stream` | `render.pdfStream()` | `application/pdf` |
| `POST /documents` | `render.document()` | descriptor, JSON |
| `GET /documents/{id}` | `documents.get(id)` | descriptor, JSON |
| `GET /documents/{id}/preview` | `documents.preview(id)` | `{ html, pageCount }`, JSON |
| `GET /documents/{id}/thumbnails?width=&format=` | `documents.thumbnails(id, { width, format })` | thumbnails, JSON |
| `DELETE /documents/{id}` | `documents.delete(id)` | `204` |

These routes have no authentication: they read and delete any document and render any template the API key can reach. They answer `404` unless the Worker has `DEMO_ROUTES=1` (`npm run dev` sets it locally; a deployment leaves it off). `/errors/not-found` and `/` stay on.

The render routes take optional `project`, `template` and `name` (into `data.name`) query parameters, defaulting to `getting-started`, `welcome` and `SDK Demo`: `GET /render/pdf?template=does-not-exist` answers the `404 TEMPLATE_NOT_FOUND` payload. An SDK error answers its `toPayload()` body and status.

The independent first-wave calls (`render.pdf`, `render.pdfStream`, `render.document`, `not-found`) run in parallel via `Promise.allSettled`. The `documents.*` calls necessarily run after `render.document` lands — they need its `documentId` — and are issued sequentially so `delete` happens last. Step 3 stays numbered so the report reads parallel to the Node demos; `renderToFile` is intentionally absent because it's a Node-only sub-export and would defeat the point of an edge-runtime demo.

## Run

```bash
cd demo/edge/cloudflare-worker
npm install
npm run dev
```

That single command:
1. Resolves `POLI_PAGE_API_KEY` from `process.env` or `.env` at the SDK repo root. Prompts on first run and saves the answer to `.env` so the next run is silent.
2. Starts `wrangler dev` on `localhost:8787`, passing the key as a CLI binding (`--var POLI_PAGE_API_KEY:…`). There's no `.dev.vars` file in this project — the key resolution lives in `demo/_shared.mjs`, shared with the Node demos.
3. Auto-opens the report page in your default browser as soon as the worker is ready.

You'll see the report page with all nine steps inline. The fact that `wrangler dev` boots without a `nodejs_compat` warning is the proof that the SDK is genuinely isomorphic.

## Test

```bash
npm run build:esm                   # from the SDK repo root
npm --prefix demo/edge/cloudflare-worker install
npm --prefix demo/edge/cloudflare-worker test
```

The test runs the real SDK against a stubbed `fetch`.

CI does not run it yet (the SDK's CI runs the root vitest suite only), so run it by hand after changing `worker.mjs` or the SDK surface the demo routes use (`toPayload()`, the thumbnails request, `preview`).

## Deploy (optional)

```bash
wrangler secret put POLI_PAGE_API_KEY
npm run deploy
```

Use a sandbox key. The contract routes stay off on a deployment (they answer `404`): set `DEMO_ROUTES=1` (`wrangler deploy --var DEMO_ROUTES:1`) only on a throwaway one, since they are public and act on the key's account.
