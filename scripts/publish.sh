#!/usr/bin/env bash
# scripts/publish.sh — local break-glass release of @poli-page/sdk to npm.
#
# NOT the canonical path. The canonical release is the tag-triggered workflow
# .github/workflows/release.yml: push a vX.Y.Z tag, approve the `npm-publish`
# environment, and CI publishes via OIDC Trusted Publishing with provenance.
#
# Use THIS script only as a fallback when GitHub Actions or npm OIDC is
# unavailable. It requires a local `npm login` and does NOT emit provenance.
#
# What it does, in order:
#   1. Pre-flight: on main, clean tree, tag doesn't already exist, and the
#      pinned API contract has the version's major.minor.
#   2. Verify: lint, typecheck, unit tests with the pinned API contract
#      (integration if API key is set).
#   3. Build: npm run build.
#   4. Pack: npm pack — show tarball contents and size.
#   5. Confirm with the user before publishing.
#   6. Publish: npm publish --access public.
#   7. Tag: create v<version> locally (does NOT push — that's manual).
#
# Usage:
#   ./scripts/publish.sh           # full release
#   ./scripts/publish.sh --dry-run # everything except the actual publish
#
# Before running, you must have manually:
#   - bumped the version in package.json
#   - moved the [Unreleased] CHANGELOG section to a real version heading
#   - committed those changes to main

set -euo pipefail

cd "$(dirname "$0")/.."

DRY_RUN=0
if [[ "${1:-}" == "--dry-run" ]]; then
	DRY_RUN=1
fi

# ─── colors (TTY-aware, NO_COLOR-aware) ─────────────────────────────────────
if [[ -t 1 && "${NO_COLOR:-}" != "1" ]]; then
	bold=$'\033[1m'
	dim=$'\033[2m'
	red=$'\033[31m'
	green=$'\033[32m'
	yellow=$'\033[33m'
	cyan=$'\033[36m'
	reset=$'\033[0m'
else
	bold=""; dim=""; red=""; green=""; yellow=""; cyan=""; reset=""
fi

step() { echo; echo "${cyan}${bold}▸ $1${reset}"; }
ok()   { echo "  ${green}✔${reset} $1"; }
fail() { echo "  ${red}✗${reset} $1" >&2; exit 1; }

# ─── 1. version + branding ──────────────────────────────────────────────────
NAME=$(node -p "require('./package.json').name")
VERSION=$(node -p "require('./package.json').version")

echo
echo "  Releasing ${bold}${NAME}@${VERSION}${reset}"
[[ $DRY_RUN -eq 1 ]] && echo "  ${yellow}⚠  dry-run mode — will pack but NOT publish${reset}"

# ─── 2. pre-flight ──────────────────────────────────────────────────────────
step "Pre-flight checks"

current_branch=$(git rev-parse --abbrev-ref HEAD)
if [[ "$current_branch" != "main" ]]; then
	if [[ $DRY_RUN -eq 1 ]]; then
		echo "  ${yellow}⚠${reset} not on main (currently on $current_branch) — allowed for --dry-run"
	else
		fail "must be on main branch (currently on $current_branch)"
	fi
else
	ok "on main branch"
fi

if ! git diff --quiet HEAD || ! git diff --cached --quiet HEAD; then
	fail "working tree has uncommitted changes — commit or stash first"
fi
ok "working tree is clean"

if git rev-parse "v$VERSION" >/dev/null 2>&1; then
	fail "tag v$VERSION already exists. Bump the version in package.json first."
fi
ok "tag v$VERSION does not exist yet"

# The SDK shares its major.minor with the Poli Page API: the pinned API
# contract must carry a stable tag of the release's major.minor.
contract_check="$(./scripts/check-contract-version.sh "$VERSION" 2>&1)" || fail "$contract_check"
ok "$contract_check"

# ─── 3. verify ──────────────────────────────────────────────────────────────
step "Lint, typecheck, unit tests"
# The unit tests include the API contract cases (tests/contract.test.ts). Use
# the contract version api-contract.pin pins, unless POLI_CONTRACT already names a file.
if [[ -z "${POLI_CONTRACT:-}" ]]; then
	contract_sha=$(sed -n '1s/^\([0-9a-f]\{40\}\) v[0-9][0-9A-Za-z.-]*$/\1/p' api-contract.pin 2>/dev/null || true)
	[[ -n "$contract_sha" ]] || fail "api-contract.pin: the first line must be '<40-hex commit> vX.Y.Z'"
	POLI_CONTRACT="$(mktemp -d)/contract.json"
	curl -fsSL --retry 12 --retry-delay 5 --retry-max-time 90 "https://raw.githubusercontent.com/poli-page/api-contract/$contract_sha/contract.json" -o "$POLI_CONTRACT" \
		|| fail "could not download the API contract $contract_sha; set POLI_CONTRACT to its contract.json"
	export POLI_CONTRACT
fi
ok "API contract: $POLI_CONTRACT"
npm run lint
npm run typecheck
npm test
ok "all checks passed"

if [[ -n "${POLI_PAGE_API_KEY:-}" ]]; then
	step "Integration tests (POLI_PAGE_API_KEY is set)"
	npm run test:integration
	ok "integration tests passed"
else
	echo "  ${dim}(POLI_PAGE_API_KEY not set — skipping integration tests)${reset}"
fi

# ─── 4. build ───────────────────────────────────────────────────────────────
step "Build"
npm run build
ok "built dist/"

# ─── 5. pack + inspect ──────────────────────────────────────────────────────
step "Pack"
TARBALL=$(npm pack | tail -n 1)
ok "packed: $TARBALL"
echo
echo "  ${dim}Tarball contents:${reset}"
tar -tzf "$TARBALL" | sed 's/^/    /'
echo
echo "  ${dim}Size:${reset} $(du -h "$TARBALL" | cut -f1)"

# ─── 6. confirm ─────────────────────────────────────────────────────────────
if [[ $DRY_RUN -eq 0 ]]; then
	echo
	read -r -p "  Publish ${bold}${NAME}@${VERSION}${reset} to npm? [y/N] " confirm
	if [[ "$confirm" != "y" && "$confirm" != "Y" ]]; then
		echo "  ${yellow}aborted by user${reset}"
		rm -f "$TARBALL"
		exit 0
	fi
fi

# ─── 7. publish ─────────────────────────────────────────────────────────────
if [[ $DRY_RUN -eq 1 ]]; then
	step "Dry run — would have run: npm publish --access public"
	rm -f "$TARBALL"
	echo
	echo "  ${green}${bold}✔ Dry run complete${reset}"
	exit 0
fi

step "Publish to npm"
npm publish --access public
ok "published $NAME@$VERSION"

# ─── 8. tag (local only — push manually) ────────────────────────────────────
step "Tag"
git tag "v$VERSION"
ok "created local tag v$VERSION"
echo "  ${dim}push it when ready:${reset} ${cyan}git push origin v$VERSION${reset}"

# ─── cleanup ────────────────────────────────────────────────────────────────
rm -f "$TARBALL"

echo
echo "  ${green}${bold}✔ Released ${NAME}@${VERSION}${reset}"
echo "  ${dim}verify with:${reset} ${cyan}npm view ${NAME}@${VERSION}${reset}"
echo
