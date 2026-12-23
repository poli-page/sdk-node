import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({
  apiKey: process.env.POLI_PAGE_API_KEY!,
  onRequest:  ({ method, url, attempt })          => console.debug({ method, url, attempt }),
  onResponse: ({ status, requestId, durationMs }) => console.log(`${status} ${requestId} ${durationMs}ms`),
  onRetry:    ({ attempt, delayMs, reason })      => console.warn(`retry ${attempt} after ${delayMs}ms: ${reason.code}`),
  onError:    (err)                               => console.error(err),
});
