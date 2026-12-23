import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({
  apiKey: process.env.POLI_PAGE_API_KEY!,
  onRequest: (event) => console.log(`→ ${event.method} ${event.url} attempt=${event.attempt}`),
  onResponse: (event) => console.log(`← ${event.status} ${event.durationMs}ms reqId=${event.requestId ?? ''}`),
  onRetry: (event) => console.warn(`↻ retry in ${event.delayMs}ms: ${event.reason.code}`),
  onError: (err) => console.error(`✗ ${err.code} ${err.requestId ?? ''}: ${err.message}`),
});

await client.render.pdf({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
});
