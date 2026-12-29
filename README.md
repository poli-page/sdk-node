# Poli Page SDK for Node.js

[![Npm](https://img.shields.io/npm/v/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Npm)](https://www.npmjs.com/package/@poli-page/sdk)
[![Downloads](https://img.shields.io/npm/dm/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Downloads)](https://www.npmjs.com/package/@poli-page/sdk)
[![Ci](https://img.shields.io/github/actions/workflow/status/poli-page/sdk-node/ci.yml?branch=main&style=flat&logo=githubactions&logoColor=ffffff&label=Ci)](https://github.com/poli-page/sdk-node/actions/workflows/ci.yml)
[![Codeql](https://img.shields.io/github/actions/workflow/status/poli-page/sdk-node/codeql.yml?branch=main&style=flat&logo=github&logoColor=ffffff&label=Codeql)](https://github.com/poli-page/sdk-node/actions/workflows/codeql.yml)
[![Coverage](https://img.shields.io/codecov/c/github/poli-page/sdk-node/main?style=flat&logo=codecov&logoColor=ffffff&label=Coverage)](https://codecov.io/gh/poli-page/sdk-node)
[![Node](https://img.shields.io/node/v/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Node)](https://nodejs.org/)
[![Types](https://img.shields.io/npm/types/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Types)](https://www.npmjs.com/package/@poli-page/sdk)
[![Install size](https://img.shields.io/npm/unpacked-size/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Install%20size)](https://www.npmjs.com/package/@poli-page/sdk)
[![Bundle](https://img.shields.io/bundlephobia/minzip/@poli-page/sdk?style=flat&logo=nodedotjs&logoColor=ffffff&label=Bundle)](https://bundlephobia.com/package/@poli-page/sdk)
[![Deps](https://img.shields.io/badge/Deps-up%20to%20date-brightgreen?style=flat&logo=nodedotjs&logoColor=ffffff)](https://github.com/poli-page/sdk-node/network/dependencies)
[![Docs](https://img.shields.io/badge/Docs-online-brightgreen?style=flat&logo=readthedocs&logoColor=ffffff)](https://poli-page.github.io/sdk-node/)
[![License](https://img.shields.io/npm/l/@poli-page/sdk?style=flat&logo=gnu&logoColor=ffffff&label=License)](LICENSE)

Official Node.js SDK for [Poli Page](https://poli.page) — render polished PDFs from HTML templates via the Poli Page API.

→ **Documentation**: https://poli-page.github.io/sdk-node/

## Install

```bash
npm install @poli-page/sdk
```

Requires Node.js 20.18 or later.

To use what is not released yet, install a commit of `main`, which carries the next release's version: `npm install --allow-git=root git+https://github.com/poli-page/sdk-node.git#<commit>` (npm 12 refuses a git dependency without `--allow-git`). npm builds the SDK on your machine: this needs git, and with `ignore-scripts=true` the installed package has no `dist/`.

## Quick start

### Render a template by slug

Set `POLI_PAGE_API_KEY` to a `sandbox` key of a fresh organization (`pp_sandbox_…`, see [Authentication & environments](#authentication--environments)), then:

<!-- example: examples/docs/quick-start.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({
  apiKey: process.env.POLI_PAGE_API_KEY!,
  // Optional: defaults to https://api.poli.page.
  baseUrl: process.env.POLI_PAGE_BASE_URL,
});

const pdf = await client.render.pdf({
  project: 'getting-started',
  template: 'welcome',
  data: { name: 'SDK Demo' },
});
// pdf is a Uint8Array
```

> **The host is configurable.** Without `baseUrl`, the SDK targets
> `https://api.poli.page`. The SDK does **not** read environment variables at
> runtime: resolve the host in your own app code (as shown above) and pass it
> in explicitly.

Every organization gets a `getting-started` project, published into its `sandbox` environment when the organization is created, with a `welcome` template. A sandbox key renders it with no setup, so the snippet above runs as-is on a fresh organization. It is a normal, editable project: in an organization that renamed it, deleted it or removed it from `sandbox`, the API answers `404 PROJECT_NOT_FOUND` or `404 PROJECT_NOT_IN_ENVIRONMENT`, so use a fresh organization to follow along.

There is no version to pick: a render uses the project's copy published in the API key's environment. For your own templates, publish the project to the environment of the key you render with, then swap the slugs:

<!-- example: examples/render-pdf.ts -->
```ts
// Demonstrates: client.render.pdf(input) — PDF bytes in memory.
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const pdf = await client.render.pdf({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001', total: 1280 },
});

// `pdf` is a Uint8Array of PDF bytes.
console.log(`Rendered ${pdf.byteLength} bytes`);
```

To preview a template or render inline HTML while you design it, use the playground: https://play.poli.page. The API and this SDK render published templates only.

### Write a PDF to disk

<!-- example: examples/docs/quick-start-to-file.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';
import { renderToFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });
await renderToFile(
  client,
  { project: 'getting-started', template: 'welcome', data: { name: 'SDK Demo' } },
  './welcome.pdf',
);
```

`renderToFile` streams response bytes directly to disk (bounded memory). It writes a temporary file next to the target and renames it into place once the PDF is complete, so a failure leaves the target untouched. A target that cannot be written (a parent that is not a writable directory, a read-only file, or one that is not a regular file, such as a directory, FIFO or `/dev/stdout`) is refused before any API call. A file it cannot write throws `PoliPageError` with code `io_error` and the message `Failed to write PDF: <path>: <reason>`.

### Try it locally — runnable demos

The repo ships three end-to-end demos that exercise every public method against the real API:

```bash
npm run demo        # Node ESM — start here
npm run demo:cjs    # Node CommonJS (verifies the dual exports map)
npm run demo:edge   # Cloudflare Worker (proof of edge-runtime support)
```

First run prompts for a `sandbox` key (`pp_sandbox_…`) and saves it to `.env`. Subsequent runs are silent. Each demo renders `getting-started`/`welcome` and walks nine steps: `render.pdf` → `render.pdfStream` → `renderToFile` → `render.document` → `documents.get` → `documents.thumbnails` → `documents.preview` → `documents.delete` → `not-found` (a render of a template that does not exist, caught as `PoliPageError` with code `TEMPLATE_NOT_FOUND`). Pick by target runtime — see [`demo/README.md`](demo/README.md#which-demo-for-which-use-case) for the full decision guide and what each demo proves.

### Stream — for large PDFs or piping to S3 / HTTP responses

<!-- example: examples/render-pdf-stream.ts -->
```ts
// Demonstrates: client.render.pdfStream(input) — a ReadableStream of PDF bytes.
import { createWriteStream } from 'node:fs';
import { Writable } from 'node:stream';
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const stream = await client.render.pdfStream({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001', total: 1280 },
});

// Read the stream to its end, in bounded memory. Any writable works: here a file,
// elsewhere an HTTP response or an upload body. In a Fastify route handler:
//   return reply.send(stream);
await stream.pipeTo(Writable.toWeb(createWriteStream('./invoice.pdf')));
```

## Working with stored documents

Every render produces a stored document, accessible via `documentId` for later download or thumbnails. `render.pdf` and `render.pdfStream` are conveniences that chain a presigned-URL fetch internally to return bytes; `render.document` returns just the descriptor (skip the auto-download when you'll fetch the bytes later).

<!-- example: examples/docs/stored-documents.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

// 1. Render and store
const doc = await client.render.document({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
  metadata: { customerId: 'cust_123' },  // your own audit data
});
// doc.documentId, doc.pageCount, doc.sizeBytes, doc.presignedPdfUrl, doc.metadata, ...

// 2. Save doc.documentId in your database
const { documentId } = doc;

// 3. Later, fetch a fresh presigned URL + download
const fresh = await client.documents.get(documentId);
const pdf = await fresh.downloadPdf();

// 4. Generate thumbnails
const thumbs = await client.documents.thumbnails(documentId, { width: 320, format: 'png' });

// 5. When done, soft-delete
await client.documents.delete(documentId);
```

The presigned URL has a 15-minute TTL. If `downloadPdf()` fails with `code: 'DOWNLOAD_FAILED'` (HTTP 403 from S3), call `documents.get(id)` to refresh and retry. `DOWNLOAD_FAILED` is never retryable, whatever the storage status: the SDK does not retry it and `isRetryable()` is `false`.

### Preview without a PDF

`client.render.preview(input)` takes the same input as `render.document` and returns the paginated HTML and its page count, without producing a PDF or storing anything (`POST /v1/preview`). To read the HTML of a document you already rendered, use `client.documents.preview(id)`.

<!-- example: examples/render-preview.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const { html, pageCount } = await client.render.preview({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
});
```

### Document integrity

Poli Page records the SHA-256 of every PDF it renders (`doc.sha256`, `null` for a document rendered before hashes were recorded). Two questions can be answered from it: what did Poli Page generate, and is this file one of those documents.

<!-- example: examples/docs/document-integrity.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';
import { verifyFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

// The proof of a document's generation, also for a deleted or expired one
const { proof, jws } = await client.documents.proof('doc_abc123');
// proof.hashes.pdfSha256, proof.document.state ('available', 'deleted', 'expired'), ...

// Which documents have this PDF? Hashed locally, never uploaded
const pdfBytes = await (await client.documents.get('doc_abc123')).downloadPdf();
const { matches } = await client.documents.verifyBytes(pdfBytes); // edge runtimes too
const fromDisk = await verifyFile(client, './invoices/INV-001.pdf'); // read as a stream
const byHash = await client.documents.verify(proof.hashes.pdfSha256);
// matches: [] when no document has this hash
```

`proof` is returned as the API sends it, and `jws` is the same payload signed by Poli Page as a compact JWS (ES256). The SDK does not check the signature: to verify it offline, use a JOSE library with the public keys at `https://api.poli.page/.well-known/jwks.json`. A document with no recorded hash raises `PROOF_NOT_AVAILABLE`. `verifyFile` and `verifyBytes` hash on your side and send only the hash: the file never leaves your machine. `verifyFile` reads regular files only: a directory, FIFO or device is refused with the reason `not a regular file`, checked without opening it. A file it cannot read throws `PoliPageError` with code `io_error` and the message `Failed to read file: <path>: <reason>`, before any request.

## Authentication & environments

An API key belongs to exactly one environment of your organization, and its text names that environment: a key is `pp_{env}_{32 lowercase hex}`, matching

```text
^pp_(?=[a-z][a-z0-9-]{0,19}_)[a-z][a-z0-9]*(?:-[a-z0-9]+)*_[0-9a-f]{32}$
```

The API resolves the environment from the key and renders the project's copy published there; the SDK never sends an environment.

| Environment                           | Key            | Watermark | Counted |
| ------------------------------------- | -------------- | --------- | ------- |
| `sandbox` (every org)                 | `pp_sandbox_…` | yes       | no      |
| `live` (every org, deletable on Pro+) | `pp_live_…`    | no        | yes     |
| created on Pro+ (e.g. `staging`)      | `pp_staging_…` | no        | yes     |

"Counted" means the render counts toward the organization's monthly PDF quota. `sandbox` renders are watermarked, are not counted, and their documents expire at most 7 days after creation. There is no watermark option: a template that wants a watermark outside `sandbox` uses the `poli-watermark` class.

Standard and service keys share this one format. Every key hits the same endpoint, `https://api.poli.page` by default or whatever you pass as `baseUrl` (see [Configuration](#configuration)). The SDK passes the key through as a Bearer token and does not check its format.

`client.auth.whoami()` returns who a key is (`GET /v1/me`), which also makes a cheap check that the key is valid:

<!-- example: examples/auth-whoami.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const { auth, key, org } = await client.auth.whoami();
// auth.mode ('api-key' | 'session'), auth.environment, auth.keyType ('standard' | 'service'), auth.projects, ...
// key.name, key.preview ('pp_sandbox_3f9a...d7e8'), key.lastUsedAt; org.slug, org.tier
```

`key` and `org` are `null` when the answer has none. The answer also carries a `user` field, `null` for an API key, which the SDK passes through without typing it.

## Methods

| Method | Returns | Description |
| ------ | ------- | ----------- |
| `client.render.pdf(input)` | `Promise<Uint8Array>` | Render a PDF, return bytes |
| `client.render.pdfStream(input)` | `Promise<ReadableStream<Uint8Array>>` | Render and stream the response |
| `client.render.document(input)` | `Promise<DocumentDescriptor>` | Render and return descriptor (skip auto-download) |
| `client.render.preview(input)` | `Promise<DocumentPreviewResult>` | Paginated HTML of a template, no PDF, nothing stored |
| `client.auth.whoami({ signal }?)` | `Promise<Identity>` | Identity of the API key: how it authenticated, the key and its organization |
| `client.documents.get(id, { signal }?)` | `Promise<DocumentDescriptor>` | Retrieve a stored document |
| `client.documents.preview(id, { signal }?)` | `Promise<DocumentPreviewResult>` | Stored document's paginated HTML |
| `client.documents.thumbnails(id, options?, { signal }?)` | `Promise<Thumbnail[]>` | Page thumbnails (JPEG/WebP/PNG, base64) |
| `client.documents.delete(id, { signal }?)` | `Promise<void>` | Soft-delete a stored document |
| `client.documents.proof(id, { signal }?)` | `Promise<DocumentProofResult>` | Proof of a document's generation and its signed JWS |
| `client.documents.verify(sha256, { signal }?)` | `Promise<VerifyResult>` | Documents whose PDF has this SHA-256 |
| `client.documents.verifyBytes(bytes, { signal }?)` | `Promise<VerifyResult>` | Hash bytes locally, then `verify` |
| `renderToFile(client, input, path)` *(from `@poli-page/sdk/node`)* | `Promise<void>` | Render and stream to disk (Node only) |
| `verifyFile(client, path, { signal }?)` *(from `@poli-page/sdk/node`)* | `Promise<VerifyResult>` | Hash a file locally as a stream, then `verify` (Node only) |

## Configuration

| Option | Type | Default | Description |
| ------ | ---- | ------- | ----------- |
| `apiKey` | string | (required) | API key; it belongs to one environment (see [Authentication & environments](#authentication--environments)) |
| `baseUrl` | string | `https://api.poli.page` | API base URL |
| `maxRetries` | number | 2 | Max retry attempts on retryable errors |
| `retryDelay` | number (ms) | 500 | Base delay before the first retry |
| `timeout` | number (ms) | 60000 | Per-request timeout; also bounds the PDF download (whole download, or idle time for `render.pdfStream`) |
| `onRequest` | function | — | Called before each HTTP attempt |
| `onResponse` | function | — | Called on each successful response, once its body is read |
| `onRetry` | function | — | Called when a retry is scheduled |
| `onError` | function | — | Called when a call terminates in error |

## Error handling

The SDK throws a single error type, `PoliPageError`, for every failure (API errors, network failures, timeouts, caller cancellation, download failures, a 2xx answer that is not JSON (`invalid_response`), a file `renderToFile` cannot write or `verifyFile` cannot read (`io_error`)):

<!-- example: examples/docs/error-handling.ts -->
```ts
import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  await client.render.pdf({ project: 'billing', template: 'invoice', data: {} });
} catch (err) {
  if (err instanceof PoliPageError) {
    if (err.isAuthError())       console.error('Check the API key');
    if (err.isRateLimitError())  console.error('Rate limited: queue for later');
    if (err.isValidationError()) console.error('Bad input:', err.message);
    if (err.isNetworkError())    console.error('Network/timeout');
    if (err.isRetryable())       console.error('The SDK already retried up to maxRetries');
    console.error(err.code, err.status, err.requestId);
  }
  throw err;
}
```

`TEMPLATE_UNSAFE` (400) means the template, a partial or an SVG asset holds script or another injection attempt: `err.message` (the API's `detail`) names the first construct found (a `<script>` element, an `onerror` attribute, a `javascript:` URL) and, for a project file, its path. The SDK does not retry it: fix the template, then call again.

`API_KEY_EXPIRED` (401) means the key's expiry has passed: create a new key in the dashboard and update `POLI_PAGE_API_KEY`. `PROJECT_OUT_OF_SCOPE` (403) means the key is restricted to other projects than the one rendered: use a key that includes the project. `PROJECT_ROLE_REQUIRED` (403) means your role on this restricted project is too low: ask a maintainer of the project, or an owner or admin, for it. `PROJECT_ACCESS_REQUIRES_PRO` (403) means project-level access needs the Pro plan or above. None of these is retried. `ACCOUNT_DELETION_SCHEDULED` (401) means the key is a personal one and its owner's account is scheduled for deletion (service account keys keep working), and `ORGANIZATION_DELETION_SCHEDULED` (401) that the organization is: every call with its keys is refused. Cancel the deletion in the dashboard; neither is retried. `INVALID_API_KEY` also covers a revoked key, a deleted environment, and a disabled or deleted service account, and a document outside a restricted key's projects answers `404 DOCUMENT_NOT_FOUND`.

For lifecycle and billing failures, route the user to actionable messages rather than treating them as opaque errors:

<!-- example: examples/docs/error-codes.ts -->
```ts
import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  await client.render.document({ project: 'billing', template: 'invoice', data: {} });
} catch (err) {
  if (!(err instanceof PoliPageError)) throw err;
  if (err.code === 'ORGANIZATION_PAYMENT_GRACE')      console.warn('Subscription has unpaid invoices.');
  else if (err.code === 'ORGANIZATION_CANCELLED')     console.warn('Subscription cancelled — service is read-only.');
  else if (err.code === 'ORGANIZATION_PURGED')        console.warn('Organization has been purged.');
  else if (err.code === 'PROJECT_NOT_IN_ENVIRONMENT') console.warn('Publish the project to this key\'s environment.');
  else if (err.code === 'DOCUMENT_NOT_FOUND')         console.warn('Show a 404');
  else if (err.code === 'DOCUMENT_GONE')              console.warn('Show a 410'); // document was deleted or expired
  else throw err; // ... or the predicate-based handling above
}
```

→ Full error reference: https://poli-page.github.io/sdk-node/reference/errors/

## Cancellation

Pass an `AbortSignal` to cancel a render in flight:

<!-- example: examples/docs/cancel-render.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 5000);

const pdf = await client.render.pdf({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
  signal: controller.signal,
});
clearTimeout(timer);
```

The `documents` methods take the signal as a last argument:

<!-- example: examples/docs/cancel-document-get.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });
const controller = new AbortController();

const doc = await client.documents.get('doc_abc123', { signal: controller.signal });
```

When the signal aborts, the SDK throws `PoliPageError` with `code: 'aborted'`.

## Observability

Hooks fire at well-defined points. They are sync, optional, and never break the request:

<!-- example: examples/docs/observability.ts -->
```ts
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({
  apiKey: process.env.POLI_PAGE_API_KEY!,
  onRequest:  ({ method, url, attempt })          => console.debug({ method, url, attempt }),
  onResponse: ({ status, requestId, durationMs }) => console.log(`${status} ${requestId} ${durationMs}ms`),
  onRetry:    ({ attempt, delayMs, reason })      => console.warn(`retry ${attempt} after ${delayMs}ms: ${reason.code}`),
  onError:    (err)                               => console.error(err),
});
```

## Retries & idempotency

The SDK retries on **5xx**, **429**, **network errors**, and **timeouts**, except `QUOTA_EXCEEDED`, `OVERAGE_CAP_EXCEEDED` (429) and `STORAGE_ACCESS_DENIED` (502), which waiting cannot fix: those are thrown at once. Before retry `n` (1-based) the SDK waits `retryDelay × 2^(n−1) × j`, with `j` a random factor in `[0.5, 1.5)`; a `Retry-After` header (seconds or HTTP-date, clamped to 30 s) replaces it when the server sends one. Every POST sends an auto-generated `Idempotency-Key` (UUID v4), the same on every retry of that call; the API does not deduplicate on it. Pass `idempotencyKey` in the input to override.

→ Full retry semantics: https://poli-page.github.io/sdk-node/production/retries-and-idempotency/

## Type system

Full type definitions ship with the package. `RenderInput` is the one input type of every render method: `project`, `template` and `data` are required. A field the API does not accept (such as `version`) fails at compile time in an object literal; passed through a variable, it compiles but the SDK never sends it.

## Concurrency & thread-safety

The client is safe to share across all async operations in a single Node process. Construct it once at startup; parallel calls to `render` are independent and share the underlying fetch connection pool. The client carries no per-request mutable state, so a single instance per process is the expected pattern.

## Runtime support

Server-side only. The SDK runs on any modern JavaScript server runtime:

- **Node.js** 20.18 or later
- **Cloudflare Workers**
- **Vercel Edge Runtime**
- **Deno**
- **Bun**

**Browsers are not supported.** API keys, whatever their environment, are
secrets and must never be shipped to a browser. Call the SDK from your
backend and proxy the result to the client.

The main entry is fully isomorphic (no `node:*` imports). The Node-only
filesystem helpers `renderToFile` and `verifyFile` live at `@poli-page/sdk/node`
and are imported separately when needed.

## Requirements

Node.js 20.18 or later.

## Documentation & support

- Platform docs: [docs.poli.page](https://docs.poli.page)
- SDK documentation: [poli-page.github.io/sdk-node](https://poli-page.github.io/sdk-node/)
- Sign up & generate API keys: [app.poli.page](https://app.poli.page)
- Issues: [github.com/poli-page/sdk-node/issues](https://github.com/poli-page/sdk-node/issues)

## Testing

`npm test` runs the unit tests and `tests/contract.test.ts`, which checks the SDK against the [Poli Page API contract](https://github.com/poli-page/api-contract) pinned by commit in `api-contract.pin`: every SDK case of `contract.json` runs against a local mock server, and every case must pass. It also runs the census of the same commit, which fails when a public method, param or error code is missing from the SDK or absent from the contract; `surface.map` tells it where they are declared. The methods it compares are those of the `render`, `documents` and `auth` namespaces, plus the helpers `surface.map` names (`verifyFile`), and every public member of the `PoliPage` client is accounted for: other exported functions, such as `renderToFile`, are not checked. The same run generates the docs site's reference pages from the contract and runs the mirror's `check-consumer.py docs`, which fails when a method has no page or no example under `examples/` or is not named in this README, when an error code is not on the errors page, or when the pin moved since the last release without a CHANGELOG "Unreleased" entry. That check reads the git history: in a shallow clone, the run first fetches the whole history and the tags from `origin`. The census and the check are fetched from the mirror, and the census is installed into a temporary virtual environment, so the run needs git, Python 3.9 or later and the network. Without `POLI_CONTRACT`, the path to that `contract.json`, the run fails (the pre-push hook too). To download the pinned one and run the tests:

```bash
sha=$(cut -d' ' -f1 api-contract.pin)
curl -fsSL -o /tmp/poli-page-contract.json "https://raw.githubusercontent.com/poli-page/api-contract/$sha/contract.json"
POLI_CONTRACT=/tmp/poli-page-contract.json npm test
```

`tests/docs-examples.test.ts` type-checks every file under `examples/` and runs it against the contract mocks. The snippets of this README are copies of those files, marked `<!-- example: <file> -->`: change the file, then the copy.

## License

[MIT](LICENSE) © Poli Page
