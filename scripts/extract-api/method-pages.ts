import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findFirst,
  renderTdType,
  summaryText,
  firstSentence,
  KIND,
  type TdNode,
  type TdParameter,
  type TdSignature,
} from './types-internal.js';
import { errorDescription } from './errors-page.js';
import { renderErrorTable } from './error-table.js';
import { methodErrorCodes, referenceMethods, type Census, type ReferenceMethod } from './contract.js';

type ParamRow = { name: string; type: string; required: boolean; description: string };

export function buildMethodPages(
  td: TdNode,
  repoRoot: string,
  census: Census,
): Array<{ slug: string; mdx: string }> {
  return referenceMethods(census).map((method) => {
    const refl = locate(td, census, method);
    if (!refl) {
      throw new Error(`extractor: could not find ${method.name} in TypeDoc output`);
    }
    // A helper shows the example of the method it calls; `renderToFile` has its own.
    const own = join(repoRoot, 'examples', `${method.slug}.ts`);
    const shared = join(repoRoot, 'examples', `${method.calls.replace('.', '-')}.ts`);
    const example = readFileSync(existsSync(own) ? own : shared, 'utf8');
    return { slug: method.slug, mdx: renderMethodPage(td, census, method, refl, example) };
  });
}

function locate(td: TdNode, { surface }: Census, method: ReferenceMethod): TdNode | undefined {
  if (method.symbol) {
    return findFirst(td, (n) => n.name === method.symbol && n.kind === KIND.Function);
  }
  const [namespace = '', name] = method.name.split('.');
  const iface = findFirst(
    td,
    (n) => n.name === surface.types[namespace]?.[0] && n.kind === KIND.Interface,
  );
  return findFirst(iface, (n) => n.name === name && n.kind === KIND.Method);
}

/**
 * The rows of the params table. A method the contract lists with its params shows those, then the
 * local params it takes, each found among the signature's params or the fields of their types,
 * and named as a caller writes it: a field of the param `options` is `options.signal`. A helper
 * shows its signature's params.
 */
function paramRows(
  td: TdNode,
  { contract, surface }: Census,
  method: ReferenceMethod,
  sig: TdSignature | undefined,
): ParamRow[] {
  const signature = sig?.parameters ?? [];
  if (!method.params) return signature.map((p) => paramRow(method.name, p));

  const declared = new Map<string, { name: string; declaration: TdParameter | TdNode }>();
  for (const p of signature) {
    const typeName = p.type?.type === 'reference' ? (p.type as { name: string }).name : '';
    declared.set(surface.params[typeName] ?? p.name, { name: p.name, declaration: p });
    const iface = findFirst(td, (n) => n.name === typeName && n.kind === KIND.Interface);
    for (const field of iface?.children ?? []) {
      if (field.kind !== KIND.Property) continue;
      declared.set(field.name, { name: `${p.name}.${field.name}`, declaration: field });
    }
  }
  const missing = method.params.filter((name) => !declared.has(name));
  if (missing.length > 0) {
    throw new Error(`extractor: ${method.name} does not declare ${missing.join(', ')}`);
  }
  return [...method.params, ...contract.localParams].flatMap((name) => {
    const found = declared.get(name);
    return found ? [paramRow(method.name, found.declaration, found.name)] : [];
  });
}

function paramRow(method: string, p: TdParameter | TdNode, name = p.name): ParamRow {
  const description = summaryText(p.comment);
  if (!description) {
    throw new Error(`extractor: ${method} parameter "${p.name}" has no description: add a TSDoc comment`);
  }
  return { name, type: renderTdType(p.type), required: !p.flags?.isOptional, description };
}

function renderMethodPage(
  td: TdNode,
  census: Census,
  method: ReferenceMethod,
  refl: TdNode,
  example: string,
): string {
  const sig = refl.signatures?.[0];
  const summary = summaryText(sig?.comment);
  const lede = summary || `${method.name} method.`;
  const description = firstSentence(summary) || `${method.name} method.`;

  const signature = renderSignature(method.name, sig);
  const parameters = paramRows(td, census, method, sig);

  const parametersBlock = parameters.length === 0
    ? ''
    : `\n## Parameters\n\n<ParamsTable params={${JSON.stringify(parameters)}} />\n`;

  const returnType = renderTdType(sig?.type);
  const returnsBlock = returnType === 'unknown' ? '' : `\n## Returns\n\n\`${returnType}\`\n`;

  const errors = methodErrorCodes(census, method).map((code) => ({ code, when: errorDescription(code) }));
  const errorsBlock = `\n## Errors\n\n${renderErrorTable(errors, '../../errors/')}\n`;

  // A JSON string is a YAML string: a colon or a quote of the doc comment stays text.
  const descLine = JSON.stringify(description.replace(/\n/g, ' ').slice(0, 150));

  return `---
title: ${method.name}
description: ${descLine}
sidebar:
  label: ${method.name}
---

import MethodSignature from '@preset/components/MethodSignature.astro';
import ParamsTable from '@preset/components/ParamsTable.astro';

<MethodSignature lang="ts" code={\`${signature}\`} />

${lede}
${parametersBlock}${returnsBlock}${errorsBlock}
## Example

\`\`\`ts
${example.trimEnd()}
\`\`\`

## See also
- [Errors](../../../production/errors/)
- [Configuration](../../../concepts/configuration/)
`;
}

function renderSignature(displayName: string, sig: TdSignature | undefined): string {
  const params = (sig?.parameters ?? [])
    .map((p) => `${p.name}${p.flags?.isOptional ? '?' : ''}: ${renderTdType(p.type)}`)
    .join(', ');
  const ret = renderTdType(sig?.type);
  return `${displayName}(${params}): ${ret}`;
}
