import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const controller = new AbortController();

const promise = client.render.pdf({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
  signal: controller.signal,
});

// Cancel after 5 seconds.
setTimeout(() => controller.abort(), 5_000);

try {
  const pdf = await promise;
} catch (err) {
  if (err instanceof PoliPageError && err.code === 'aborted') {
    console.log('cancelled');
  } else {
    throw err;
  }
}
