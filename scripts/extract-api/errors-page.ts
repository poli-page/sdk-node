import { renderErrorTable } from './error-table.js';
import { errorCodes, type Census } from './contract.js';

// The description of each error code, grouped as the reference page shows them. Which codes exist
// is the contract's say: `buildErrorsPage` fails on a code without a description, and on a
// description of no code. The production/errors narrative explains the common ones.
const SDK_INTERNAL = [
  { code: 'invalid_options', when: 'Constructor options are missing or malformed. Thrown before any HTTP call. Not retryable.' },
  { code: 'network_error',   when: 'TCP/TLS-level failure reaching the API (`Network request failed`; the `fetch` error is the `cause`). Retryable.' },
  { code: 'timeout',         when: 'The request did not complete within `timeout`. Retryable.' },
  { code: 'aborted',         when: 'Caller-supplied `signal` aborted the request. Not retryable.' },
  { code: 'DOWNLOAD_FAILED', when: 'Fetching the PDF bytes from the presigned URL failed (`downloadPdf()`, `render.pdf`, `render.pdfStream`), or outlasted `timeout` (`Failed to download PDF: timeout`). Never retryable, whatever the storage status; refresh with `documents.get(id)`.' },
  { code: 'invalid_response', when: 'A 2xx answer whose body is not JSON, from a method that expects JSON (`Invalid response: HTTP <status> body is not JSON`, with the real status). Not retryable.' },
  { code: 'io_error',         when: '`renderToFile` could not write the file (`Failed to write PDF: <reason>`; the target is left untouched), or `verifyFile` could not read it (`Failed to read file: <reason>`, `not a regular file` for a directory, FIFO or device; no request is sent). The runtime error is the `cause`. Not retryable.' },
];

const API_AUTH = [
  { code: 'MISSING_API_KEY',  when: '401: no API key in the request. Not retryable.' },
  { code: 'INVALID_API_KEY',  when: '401: the API key is malformed, revoked, or of a deleted environment or a disabled or deleted service account. Not retryable.' },
  { code: 'API_KEY_EXPIRED',  when: '401: the key\'s expiry has passed. Not retryable.' },
  { code: 'ACCOUNT_DELETION_SCHEDULED', when: '401: a personal key whose owner\'s account deletion is scheduled. Not retryable.' },
  { code: 'ORGANIZATION_DELETION_SCHEDULED', when: '401: the organization is scheduled for deletion. Not retryable.' },
];

const API_ORGANIZATION = [
  { code: 'ORGANIZATION_PAYMENT_GRACE', when: '403: the organization is in payment grace: read-only, writes are refused. Not retryable.' },
  { code: 'ORGANIZATION_CANCELLED',     when: '403: the organization has been cancelled: read-only until purge. Not retryable.' },
  { code: 'ORGANIZATION_PURGED',        when: '410: the organization has been purged. Not retryable.' },
  { code: 'ORGANIZATION_MIGRATING',     when: '503: the organization\'s storage is being migrated. Retryable.' },
  { code: 'FORBIDDEN',                  when: '403: a document of another organization, or of another environment than the key\'s. Not retryable.' },
  { code: 'PROJECT_OUT_OF_SCOPE',       when: '403: the key is restricted to other projects than the one rendered. Not retryable.' },
  { code: 'PROJECT_ROLE_REQUIRED',      when: '403: the principal\'s role on a restricted project is too low. Not retryable.' },
  { code: 'PROJECT_ACCESS_REQUIRES_PRO', when: '403: project-level access needs the Pro plan or above. Not retryable.' },
  { code: 'ENVIRONMENT_PROTECTED',      when: '403: `documents.delete` in a protected environment without the owner or admin role. Not retryable.' },
  { code: 'THUMBNAILS_NOT_AVAILABLE',   when: '403: `documents.thumbnails` on the Free tier. Not retryable.' },
];

const API_NOT_FOUND = [
  { code: 'NOT_FOUND',                  when: '404: generic not found, e.g. a removed route. Not retryable.' },
  { code: 'PROJECT_NOT_FOUND',          when: '404: no project with this slug in the organization. Not retryable.' },
  { code: 'PROJECT_NOT_IN_ENVIRONMENT', when: '404: the project was never published in the key\'s environment, or was removed from it. Not retryable.' },
  { code: 'ENVIRONMENT_NOT_FOUND',      when: '404: the environment of the request does not exist. Not retryable.' },
  { code: 'TEMPLATE_NOT_FOUND',         when: '404: the template is absent from the environment\'s published copy of the project. Not retryable.' },
  { code: 'DOCUMENT_NOT_FOUND',         when: '404: no stored document matches the supplied id. Not retryable.' },
  { code: 'DOCUMENT_GONE',              when: '410: the document was deleted, or is a sandbox document older than 30 days. Not retryable.' },
  { code: 'PROOF_NOT_AVAILABLE',        when: '404: `documents.proof` on a document with no recorded hash. Not retryable.' },
];

const API_VALIDATION = [
  { code: 'VALIDATION_ERROR',              when: '400: the body failed validation, e.g. an unknown field or thumbnail options out of bounds. Not retryable.' },
  { code: 'MISSING_DATA',                  when: '400: the request body lacks the required `data` field. Not retryable.' },
  { code: 'MISSING_TEMPLATE_SLUG',         when: '400: the template slug is missing. Not retryable.' },
  { code: 'PROJECT_REQUIRED_FOR_DOCUMENT', when: '400: a render without `project`. Not retryable.' },
  { code: 'ENVIRONMENT_MISMATCH',          when: '400: the request named another environment than the key\'s. The SDK never sends one. Not retryable.' },
  { code: 'TEMPLATE_ERROR',                when: '400: the engine rejected the template or its data. Not retryable.' },
  { code: 'TEMPLATE_UNSAFE',               when: '400: the template, a partial or an SVG asset holds an injection attempt; `detail` names it. Not retryable.' },
  { code: 'EMPTY_DOCUMENT',                when: '400: the render produced zero pages. Not retryable.' },
  { code: 'RENDER_BODY_TOO_LARGE',         when: '413: the request body is too large. Not retryable.' },
  { code: 'DOCUMENT_TOO_LARGE',            when: '413: the document exceeds an engine cap. Not retryable.' },
  { code: 'UNSUPPORTED_FEATURE',           when: '422: the document uses something the renderer does not support; the error message names it. Not retryable.' },
];

const API_RATE = [
  { code: 'RATE_LIMIT_EXCEEDED',  when: '429: too many requests for this key. Retryable.' },
  { code: 'QUOTA_EXCEEDED',       when: '429: monthly quota reached. Not retryable: it lasts until the monthly reset.' },
  { code: 'OVERAGE_CAP_EXCEEDED', when: '429: overage cap reached (paid tiers). Not retryable: it lasts until the monthly reset.' },
];

const API_SERVER = [
  { code: 'INTERNAL_ERROR',        when: '500: unexpected server error, or a response body that is not JSON. Retryable.' },
  { code: 'STORAGE_ERROR',         when: '500: the API could not look up the organization\'s storage. Retryable.' },
  { code: 'TEMPLATE_HTML_MISSING', when: '500: a render or a preview found the template but not its stored HTML. Retryable.' },
  { code: 'STORAGE_ACCESS_DENIED', when: '502: the organization\'s own storage bucket refuses access. Not retryable: restore the bucket role, then call again.' },
  { code: 'PUBLISH_IN_PROGRESS',   when: '503: the project is being published into this environment; honours `Retry-After`. Retryable.' },
  { code: 'RENDER_TIMEOUT',        when: '504: the engine\'s time budget expired. Retryable.' },
  { code: 'PROOF_SIGNING_UNAVAILABLE', when: '503: `documents.proof` could not sign the proof for now. Retryable.' },
];

export const ALL_ROWS = [
  ...SDK_INTERNAL, ...API_AUTH, ...API_ORGANIZATION, ...API_NOT_FOUND, ...API_VALIDATION, ...API_RATE, ...API_SERVER,
];

// The description of a code, as the errors page prints it. Throws on a code the
// page does not list, so a method page cannot name a code without a description.
export function errorDescription(code: string): string {
  const row = ALL_ROWS.find((r) => r.code === code);
  if (!row) {
    throw new Error(`extractor: error code "${code}" has no description on the errors page: add it to errors-page.ts`);
  }
  return row.when;
}

export function buildErrorsPage(census: Census): string {
  const codes = errorCodes(census);
  const described = ALL_ROWS.map((r) => r.code);
  codes.forEach(errorDescription);
  const unknown = described.filter((code) => !codes.includes(code));
  if (unknown.length > 0) {
    throw new Error(`extractor: the contract has no error code ${unknown.join(', ')}: remove it from errors-page.ts`);
  }

  return `---
title: Errors
description: All error codes raised by PoliPageError, grouped by source.
---

Every failure thrown by the SDK is an instance of \`PoliPageError\` with a \`code\`. SDK-internal codes are lowercase, except \`DOWNLOAD_FAILED\`; codes from the API are uppercase. Each API code is listed with its HTTP status and whether the SDK retries it. The API may add codes: the SDK passes an unknown code through verbatim.

## SDK-internal

${renderErrorTable(SDK_INTERNAL)}

## Authentication

${renderErrorTable(API_AUTH)}

## Organization and access

${renderErrorTable(API_ORGANIZATION)}

## Not found

${renderErrorTable(API_NOT_FOUND)}

## Validation

${renderErrorTable(API_VALIDATION)}

## Rate and quota

${renderErrorTable(API_RATE)}

## Server

${renderErrorTable(API_SERVER)}
`;
}
