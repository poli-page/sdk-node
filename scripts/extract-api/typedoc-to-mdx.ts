import { findFirst, summaryText, type TdNode, KIND } from './types-internal.js';
import { referenceMethods, type Census, type ReferenceMethod } from './contract.js';

export function buildClientPage(td: TdNode, census: Census): string {
  const cls = findFirst(td, (n) => n.name === 'PoliPage' && n.kind === KIND.Class);
  const lede = summaryText(cls?.comment) || 'The Poli Page client — the single entry point to the Node.js SDK.';

  const methods = referenceMethods(census);
  const link = ({ name, slug }: ReferenceMethod) => `[\`${name}\`](../methods/${slug}/)`;
  const namespaces = Object.keys(census.surface.types).map((namespace) => {
    const own = methods.filter((m) => m.name.startsWith(`${namespace}.`));
    return `- \`${namespace}\`: ${own.map(link).join(', ')}`;
  });
  const helpers = methods.filter((m) => m.symbol).map(link).join(', ');

  return `---
title: Client
description: The PoliPage class — the only entry point to the Node.js SDK.
---

import MethodSignature from '@preset/components/MethodSignature.astro';

<MethodSignature lang="ts" code={\`new PoliPage(options: PoliPageOptions)\`} />

${lede}

## Constructor

The constructor takes a single options object. The only required field is \`apiKey\`. See [\`PoliPageOptions\`](../types/) for every field.

## Namespaces

The client groups its methods in namespaces:

${namespaces.join('\n')}

These standalone functions ship from the \`@poli-page/sdk/node\` subexport: ${helpers}.

## See also
- [Types](../types/)
- [Errors](../errors/)
- [Runtime support](../runtime-support/)
`;
}
