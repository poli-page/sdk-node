import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import mdx from '@astrojs/mdx';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';

import {
  polipagePreset,
  enforcePageShape,
  canonicalSlugs,
} from './src/preset/index.js';
import { rehypeInlineCodeBreaks } from './src/preset/theme/inline-code-breaks.js';
import { withTheme } from './src/preset/theme/with-theme.js';

// The preset lives at docs/src/preset/. It's vendored from the
// sdk-docs-preset reference repo; see docs/src/preset/README.md.
// The `@preset` alias is what every MDX file uses to import shared
// components (e.g. `@preset/components/ApiKeyCallout.astro`) and the
// shared CSS path (`@preset/styles/poli-page.css`).
const presetRoot = fileURLToPath(new URL('./src/preset', import.meta.url));

// `@examples` is the repository's examples/ folder: pages embed its files as text
// (`?raw`), so the code on a page is code the tests type-check and run.
const examplesRoot = fileURLToPath(new URL('../examples', import.meta.url));

// The page-set lint, with the SDK profile (the default). It goes in both places:
// `markdown.processor` lints `.md` pages, `mdx()` lints `.mdx` pages.
const lint = [enforcePageShape, canonicalSlugs];

// The theme's plugin that keeps inline code chips whole and wraps tables so a wide
// one scrolls. Like the lint, it goes in both places.
const rehype = [rehypeInlineCodeBreaks];

// Run `astro build` from this folder (`npm run build` in docs/): the preset
// and the lint read the pages from the working directory.
export default defineConfig({
  site: 'https://poli-page.github.io',
  base: '/sdk-node',
  // The site has no home page: `/` opens on Install (a static build writes a meta-refresh index.html).
  redirects: { '/': '/sdk-node/getting-started/install/' },
  vite: {
    resolve: {
      alias: { '@preset': presetRoot, '@examples': examplesRoot },
    },
  },
  markdown: {
    processor: unified({ remarkPlugins: lint, rehypePlugins: rehype }),
  },
  integrations: [
    starlight(
      withTheme(
        polipagePreset({
          language: 'node',
          repo: 'poli-page/sdk-node',
          package: { kind: 'npm', name: '@poli-page/sdk' },
          minRuntime: '20.18',
        }),
      ),
    ),
    // After starlight(), so Starlight uses this mdx() instead of its own.
    // Astro 6 no longer turns GFM on for a standalone mdx(): without `gfm: true`, tables print as raw text.
    mdx({ optimize: true, gfm: true, remarkPlugins: lint, rehypePlugins: rehype }),
  ],
});
