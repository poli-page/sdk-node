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
