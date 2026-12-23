import { writeFile } from 'node:fs/promises';
import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const pdf = await client.render.pdf({
  project: 'getting-started',
  template: 'welcome',
  data: { name: 'SDK Demo' },
});

await writeFile('./welcome.pdf', pdf);
