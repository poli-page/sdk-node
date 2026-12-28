// What the reference pages take from the API contract `api-contract.pin` names: the methods, their
// params and the error codes. `surface.map`, which the census reads too, says where the SDK
// declares them. Types and doc comments come from TypeDoc.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

export interface Contract {
  readonly sdkMethods: readonly {
    readonly method: string;
    readonly route: string;
    readonly params: readonly { readonly name: string }[];
  }[];
  readonly localHelpers: readonly string[];
  readonly localParams: readonly string[];
  readonly routes: readonly {
    readonly method: string;
    readonly path: string;
    readonly responses: readonly { readonly body: { readonly kind: string } }[];
  }[];
  readonly errors: readonly { readonly code: string; readonly method: string; readonly route: string }[];
  readonly policy: {
    readonly apiCodes: Readonly<Record<string, number>>;
    readonly sdkErrors: Readonly<Record<string, unknown>>;
  };
  readonly reservedCodes: Readonly<Record<string, number>>;
}

export interface Surface {
  readonly types: Readonly<Record<string, readonly string[]>>;
  /** Local helpers that are exported functions, as `file:symbol`. */
  readonly members: Readonly<Record<string, string>>;
  /** The contract param each options type stands for. */
  readonly params: Readonly<Record<string, string>>;
}

export interface Census {
  readonly contract: Contract;
  readonly surface: Surface;
}

export interface ReferenceMethod {
  /** As the reference shows it: `render.pdf`, or the name of an exported function. */
  readonly name: string;
  readonly slug: string;
  /** The contract method it calls. */
  readonly calls: string;
  /** Set for an exported function, which TypeDoc lists outside any namespace. */
  readonly symbol?: string;
  /** The contract params, for a method the contract lists with its params. */
  readonly params?: readonly string[];
}

/** Reads `surface.map` and the pinned contract: `POLI_CONTRACT`, else downloaded from the mirror. */
export async function loadCensus(repoRoot: string): Promise<Census> {
  const surface = JSON.parse(readFileSync(join(repoRoot, 'surface.map'), 'utf8')) as Surface;
  const path = process.env.POLI_CONTRACT;
  if (path) return { contract: JSON.parse(readFileSync(path, 'utf8')) as Contract, surface };

  const [commit] = readFileSync(join(repoRoot, 'api-contract.pin'), 'utf8').split(' ');
  const url = `https://raw.githubusercontent.com/poli-page/api-contract/${commit}/contract.json`;
  const response = await fetchRetried(url);
  if (!response.ok) throw new Error(`extractor: GET ${url}: HTTP ${response.status}`);
  return { contract: (await response.json()) as Contract, surface };
}

// A network error, a 429 or a 5xx is tried again for a minute, as in the workflows.
async function fetchRetried(url: string, retries = 12): Promise<Response> {
  const response = await fetch(url).catch((error: unknown) => {
    if (retries === 0) throw error;
  });
  if (response && (retries === 0 || (response.status !== 429 && response.status < 500))) return response;
  await setTimeout(5000);
  return fetchRetried(url, retries - 1);
}

function slugOf(name: string): string {
  return name.replace(/([a-z0-9])(?=[A-Z])/g, '$1-').replace('.', '-').toLowerCase();
}

export function referenceMethods({ contract, surface }: Census): ReferenceMethod[] {
  const methods: ReferenceMethod[] = contract.sdkMethods.map((m) => ({
    name: m.method,
    slug: slugOf(m.method),
    calls: m.method,
    params: m.params.map((p) => p.name),
  }));
  const helpers = contract.localHelpers.map((helper): ReferenceMethod => {
    // `documents.verifyBytes` and `documents.verifyFile` both call `documents.verify`.
    const calls = contract.sdkMethods.find((m) => helper.startsWith(m.method))?.method;
    if (!calls) throw new Error(`extractor: no contract method behind the helper ${helper}`);
    const symbol = surface.members[helper]?.split(':')[1];
    const name = symbol ?? helper;
    return { name, slug: slugOf(name), calls, ...(symbol && { symbol }) };
  });
  // The one public function the census does not list: it writes what `render.pdfStream` returns.
  const renderToFile = {
    name: 'renderToFile',
    slug: 'render-to-file',
    calls: 'render.pdfStream',
    symbol: 'renderToFile',
  };
  return [...methods, ...helpers, renderToFile];
}

/** Every error code the SDK can raise or pass on. */
export function errorCodes({ contract }: Census): string[] {
  return [
    ...new Set([
      ...Object.keys(contract.policy.sdkErrors),
      ...Object.keys(contract.policy.apiCodes),
      ...Object.keys(contract.reservedCodes),
    ]),
  ];
}

/** The codes a method can raise: those of its route, then those the SDK adds. */
export function methodErrorCodes({ contract }: Census, method: ReferenceMethod): string[] {
  const route = contract.sdkMethods.find((m) => m.method === method.calls)?.route;
  const fromApi = contract.errors
    // `*` is any route.
    .filter((e) => e.method === '*' || `${e.method} ${e.route}` === route)
    .map((e) => e.code);
  const answersJson = contract.routes
    .find((r) => `${r.method} ${r.path}` === route)
    ?.responses.some((r) => r.body.kind === 'json');
  const fromSdk = [
    'network_error',
    'timeout',
    'aborted',
    ...(answersJson ? ['invalid_response'] : []),
    // The two methods that fetch the PDF bytes after the render.
    ...(['render.pdf', 'render.pdfStream'].includes(method.calls) ? ['DOWNLOAD_FAILED'] : []),
    // An exported function reads or writes a file.
    ...(method.symbol ? ['io_error'] : []),
  ];
  // `documents.verify` answers VALIDATION_ERROR to a malformed hash. Its helpers hash the file
  // themselves, so the hash they send is well formed.
  const hashes = method.calls === 'documents.verify' && method.name !== method.calls;
  return [...new Set([...fromApi, ...fromSdk])].filter(
    (code) => !(hashes && code === 'VALIDATION_ERROR'),
  );
}
