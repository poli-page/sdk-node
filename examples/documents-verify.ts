// Demonstrates: client.documents.verify(sha256), client.documents.verifyBytes(bytes)
// and verifyFile(client, path) from @poli-page/sdk/node: which documents have this PDF?
import { PoliPage } from '@poli-page/sdk';
import { verifyFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

// Hash a file on disk, read as a stream. Only the hash is sent, never the file.
const { matches } = await verifyFile(client, './invoices/INV-001.pdf');

if (matches.length === 0) {
  console.log('No Poli Page document has this PDF.');
}
for (const match of matches) {
  const template = match.templateSlug ?? 'unknown template';
  console.log(`${match.documentId}: ${template}, ${match.createdAt} (${match.state})`);
}

// Bytes already in memory (runs on edge runtimes too), or a hash you computed.
const pdf = await (await client.documents.get('doc_abc123')).downloadPdf();
await client.documents.verifyBytes(pdf);
await client.documents.verify('93e31154c364805a3ef8c904bc257f5ef77600c31b67d392704cd6e1e9cd0657');
