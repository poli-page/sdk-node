import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const doc = await client.render.document({ project: 'billing', template: 'invoice', data: {} });
// doc.storage: 'ephemeral', doc.deleteAfter: '2026-12-27T10:00:00.000Z'
const pdf = await doc.downloadPdf(); // before deleteAfter, while the document exists
