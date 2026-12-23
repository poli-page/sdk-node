import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });
const controller = new AbortController();

const t = setTimeout(() => controller.abort(), 10_000);
try {
  const pdf = await client.render.pdf({
    project: 'billing',
    template: 'invoice',
    data: { invoiceNumber: 'INV-001' },
    signal: controller.signal,
  });
} finally {
  clearTimeout(t);
}
