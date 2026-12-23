import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({
  apiKey: process.env.POLI_PAGE_API_KEY!,
  timeout: 30_000,
  maxRetries: 3,
  retryDelay: 250,
  onRequest: (event) => console.log(`→ ${event.method} ${event.url}`),
  onResponse: (event) => console.log(`← ${event.status} in ${event.durationMs}ms`),
});
