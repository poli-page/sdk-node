// Demonstrates: client.render.pdfStream(input) — a ReadableStream of PDF bytes.
import { createWriteStream } from 'node:fs';
import { Writable } from 'node:stream';
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const stream = await client.render.pdfStream({
  project: 'billing',
  template: 'invoice',
  data: { invoiceNumber: 'INV-001', total: 1280 },
});

// Read the stream to its end, in bounded memory. Any writable works: here a file,
// elsewhere an HTTP response or an upload body. In a Fastify route handler:
//   return reply.send(stream);
await stream.pipeTo(Writable.toWeb(createWriteStream('./invoice.pdf')));
