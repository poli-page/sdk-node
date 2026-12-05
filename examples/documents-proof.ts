// Demonstrates: client.documents.proof(id): the proof of a document's generation.
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const { proof, jws } = await client.documents.proof('doc_abc123');

console.log(`Document ${proof.document.id} (${proof.document.state})`);
console.log(`PDF SHA-256: ${proof.hashes.pdfSha256}`);

// `jws` is the same proof signed by Poli Page (compact JWS, ES256). The SDK does
// not check the signature: verify it with a JOSE library against the keys at
// https://api.poli.page/.well-known/jwks.json.
console.log(`Signed proof: ${jws.length} characters`);
