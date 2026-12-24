import { errorCodes, referenceMethods, type Census } from './contract.js';

export function buildMetaSidecar(packageVersion: string, census: Census): unknown {
  return {
    language: 'node',
    package: { kind: 'npm', name: '@poli-page/sdk', version: packageVersion },
    extractedAt: new Date().toISOString(),
    extractorVersion: '0.1.0',
    client: { name: 'PoliPage', kind: 'class' },
    methods: referenceMethods(census).map(({ slug, name }) => ({ slug, name })),
    errors: errorCodes(census).map((code) => ({ code })),
  };
}
