import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  await client.render.document({ project: 'billing', template: 'invoice', data: {} });
} catch (err) {
  if (!(err instanceof PoliPageError)) throw err;
  if (err.code === 'ORGANIZATION_PAYMENT_GRACE')      console.warn('Subscription has unpaid invoices.');
  else if (err.code === 'ORGANIZATION_CANCELLED')     console.warn('Subscription cancelled — service is read-only.');
  else if (err.code === 'ORGANIZATION_PURGED')        console.warn('Organization has been purged.');
  else if (err.code === 'PROJECT_NOT_IN_ENVIRONMENT') console.warn('Publish the project to this key\'s environment.');
  else if (err.code === 'DOCUMENT_NOT_FOUND')         console.warn('Show a 404');
  else if (err.code === 'DOCUMENT_GONE')              console.warn('Show a 410'); // document was deleted or expired
  else throw err; // ... or the predicate-based handling above
}
