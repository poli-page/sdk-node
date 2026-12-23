import { PoliPage, PoliPageError } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

try {
  await client.render.pdf({ project: 'billing', template: 'invoice', data: {} });
} catch (err) {
  if (err instanceof PoliPageError) {
    if (err.isAuthError())       console.error('Check the API key');
    if (err.isRateLimitError())  console.error('Rate limited: queue for later');
    if (err.isValidationError()) console.error('Bad input:', err.message);
    if (err.isNetworkError())    console.error('Network/timeout');
    if (err.isRetryable())       console.error('The SDK already retried up to maxRetries');
    console.error(err.code, err.status, err.requestId);
  }
  throw err;
}
