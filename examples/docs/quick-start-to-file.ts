import { PoliPage } from '@poli-page/sdk';
import { renderToFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });
await renderToFile(
  client,
  { project: 'getting-started', template: 'welcome', data: { name: 'SDK Demo' } },
  './welcome.pdf',
);
