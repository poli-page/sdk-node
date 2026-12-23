import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const { html, pageCount } = await client.render.preview({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
});
