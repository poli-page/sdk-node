import { PoliPage } from '@poli-page/sdk';
import { verifyFile } from '@poli-page/sdk/node';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

// The proof of a document's generation, also for a deleted or expired one
const { proof, jws } = await client.documents.proof('doc_abc123');
// proof.hashes.pdfSha256, proof.document.state ('available', 'deleted', 'expired'), ...

// Which documents have this PDF? Hashed locally, never uploaded
const pdfBytes = await (await client.documents.get('doc_abc123')).downloadPdf();
const { matches } = await client.documents.verifyBytes(pdfBytes); // edge runtimes too
const fromDisk = await verifyFile(client, './invoices/INV-001.pdf'); // read as a stream
const byHash = await client.documents.verify(proof.hashes.pdfSha256);
// matches: [] when no document has this hash
