import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  await client.render.pdf({ project: 'billing', template: 'invoice', data: {} });
} catch (err) {
  if (err instanceof PoliPageError) {
    console.error(err.code, err.requestId, err.message);
  } else {
    throw err;
  }
}
