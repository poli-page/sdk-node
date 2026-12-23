import { PoliPage } from '@poli-page/sdk';

const client = new PoliPage({ apiKey: process.env.POLI_PAGE_API_KEY! });

const { auth, key, org } = await client.auth.whoami();
// auth.mode ('api-key' | 'session'), auth.environment, auth.keyType ('standard' | 'service'), auth.projects, ...
// key.name, key.preview ('pp_sandbox_3f9a...d7e8'), key.lastUsedAt; org.slug, org.tier
