import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  const pdf = await client.render.pdf({
    project: 'billing',
    template: 'invoice',
    data: { invoiceNumber: 'INV-001' },
  });
  // ...
} catch (err) {
  if (err instanceof PoliPageError && err.code === 'QUOTA_EXCEEDED') {
    // Not retried by the SDK: queue the job until the monthly reset.
    console.warn('Quota exhausted: render the invoice after the monthly reset.');
  } else {
    throw err;
  }
}
