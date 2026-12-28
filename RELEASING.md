# Releasing

## Versions

`@poli-page/sdk` shares its major.minor with the Poli Page API: SDK `0.19.x`
talks to API `0.19` and passes the [API contract](https://github.com/poli-page/api-contract)
`v0.19.0`, and is released once the API runs that version. Patch numbers are
free: a fix to the SDK alone is a patch, whatever the API's patch. A change
of the API contract, a new SDK feature and a raise of the minimum Node.js
version are each a minor. The SDK may skip minors when it has nothing to ship
for one. Both `scripts/publish.sh` and the Release workflow refuse a version
whose major.minor differs from the contract version pinned in
`api-contract.pin` (`scripts/check-contract-version.sh`).

`main` carries the version of the next release, so that whoever installs a
commit of `main` gets that version. The version is set in `package.json`,
`package-lock.json` and
`demo/edge/cloudflare-worker/public/demo-manifest.json` (a test fails when the
manifest differs from `package.json`, another when the major.minor of
`package.json` differs from the one `api-contract.pin` names).

Only a new major may remove a public symbol of the last release: an export of
the package's entry points, a public member of an exported class or object
type, or a literal of an exported union. At 0.x the new major is 1.0.0: a new
minor is not enough. `scripts/check-contract-version.sh` checks this at release
time; run it with no argument to check the working tree.

## Steps

1. On a branch, check that `main`'s version is the `X.Y.Z` to release (set it
   if not), move the `[Unreleased]` entries of `CHANGELOG.md` under
   `## [X.Y.Z] - <date>`, and merge it to `main` through a pull request.
2. Tag the merge commit `vX.Y.Z` and push the tag. The Release workflow
   (`.github/workflows/release.yml`) checks that the tag matches
   `package.json`, that the version is not on npm yet and that the pinned API
   contract has the tag's major.minor, then runs the full checks.
3. Approve the `npm-publish` environment. The workflow publishes to npm with
   provenance (OIDC Trusted Publishing) and creates the GitHub Release from the
   `CHANGELOG.md` section.
4. Right after the release, set the next version on `main` through a pull
   request, so that `main` never carries a released version.

`scripts/publish.sh` is the break-glass path when GitHub Actions or npm OIDC is
unavailable: it runs the same checks locally, then publishes without
provenance. `npm run release:dry-run` runs everything except the publish.
