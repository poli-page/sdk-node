import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

// 1. Render and store
const doc = await client.render.document({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001' },
  metadata: { customerId: 'cust_123' },  // your own audit data
});
// doc.documentId, doc.pageCount, doc.sizeBytes, doc.presignedPdfUrl, doc.metadata, ...

// 2. Save doc.documentId in your database
const { documentId } = doc;

// 3. Later, fetch a fresh presigned URL + download
const fresh = await client.documents.get(documentId);
const pdf = await fresh.downloadPdf();

// 4. Generate thumbnails
const thumbs = await client.documents.thumbnails(documentId, { shortSide: 320, format: 'png' });

// 5. When done, soft-delete
await client.documents.delete(documentId);
