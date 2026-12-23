import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });
const controller = new AbortController();

const doc = await client.documents.get('doc_abc123', { signal: controller.signal });
