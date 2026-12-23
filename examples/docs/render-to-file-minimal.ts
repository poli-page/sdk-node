import { PoliPage } from '@poli-page/sdk';
import { renderToFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

await renderToFile(
  client,
  { project: 'billing', template: 'invoice', data: {} },
  './out.pdf',
);
