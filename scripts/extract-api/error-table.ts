export interface ErrorRow {
  readonly code: string;
  readonly when: string;
}

// The vendored ErrorTable prints its props as text, carries no per-row anchor
// and cannot hold a link, so the reference pages render the table themselves,
// with the same markup and class (the theme styles `.pp-error-table`).

// The anchor of a code's row on the errors page.
export function errorAnchor(code: string): string {
  return `error-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\{/g, '&#123;')
    .replace(/\}/g, '&#125;');
}

// Escapes the text, then turns each `backticked` span into <code>.
function renderInline(s: string): string {
  return escapeHtml(s).replace(/`([^`]+)`/g, '<code>$1</code>');
}

/**
 * An error table as HTML for an MDX page. `linkTo` makes each code a link to its
 * entry on the errors page (a relative URL to that page); without it each row
 * carries the anchor those links point at.
 */
export function renderErrorTable(rows: readonly ErrorRow[], linkTo?: string): string {
  const body = rows
    .map((r) => {
      const code = `<code>${escapeHtml(r.code)}</code>`;
      const cell = linkTo ? `<a href="${linkTo}#${errorAnchor(r.code)}">${code}</a>` : code;
      const id = linkTo ? '' : ` id="${errorAnchor(r.code)}"`;
      return `<tr${id}><td>${cell}</td><td>${renderInline(r.when)}</td></tr>`;
    })
    .join('\n');
  return `<table class="pp-error-table">\n<thead><tr><th>Code</th><th>When</th></tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}
