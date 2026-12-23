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
