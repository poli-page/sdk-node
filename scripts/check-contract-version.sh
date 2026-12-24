#!/usr/bin/env bash
# scripts/check-contract-version.sh — the release's major.minor must be the
# pinned API contract's, and only a new major may remove a public symbol.
#
# Usage: scripts/check-contract-version.sh [X.Y.Z]   (or vX.Y.Z, or a prerelease)
#
# The SDK shares its major.minor with the Poli Page API, so a release X.Y.z
# must pass the API contract X.Y. This reads the contract commit pinned in
# api-contract.pin (never its `vX.Y.Z` label), lists the contract repository's
# tags, and fails unless that commit carries a stable tag vX.Y.Z with the
# release's major.minor. Patch numbers are free.
#
# It then compares the public symbols of the last release (the highest stable
# tag below X.Y.Z) with the working tree's, and fails when one is gone and X is
# not a new major. With no argument it does this alone, for package.json's
# version: main may pin a contract that is not released yet.
#
# Run by scripts/publish.sh and by the Release workflow. API_CONTRACT_REMOTE
# and SDK_REMOTE override the two repositories (to test against local ones).

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIN_FILE="$REPO_ROOT/api-contract.pin"
REMOTE="${API_CONTRACT_REMOTE:-https://github.com/poli-page/api-contract.git}"
SDK_REMOTE="${SDK_REMOTE:-https://github.com/poli-page/sdk-node.git}"

fail() {
	echo "check-contract-version: $1" >&2
	exit 1
}

[ "$#" -le 1 ] || fail "usage: $(basename "$0") [X.Y.Z]"
given="${1:-$(node -p 'require(process.argv[1]).version' "$REPO_ROOT/package.json")}"
version="${given#v}"
if ! [[ "$version" =~ ^([0-9]+)\.([0-9]+)\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]]; then
	fail "release version '$given' is not X.Y.Z"
fi
release_major="${BASH_REMATCH[1]}"
release_minor="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}"

check_contract() {
	local contract_sha short_sha tags stable_tags tag pinned

	# The first line of api-contract.pin: "<40-hex commit> vX.Y.Z". CI and the Release workflow read the same file.
	contract_sha="$(sed -n '1s/^\([0-9a-f]\{40\}\) v[0-9][0-9A-Za-z.-]*$/\1/p' "$PIN_FILE" 2>/dev/null || true)"
	[ -n "$contract_sha" ] || fail "api-contract.pin: the first line must be '<40-hex commit> vX.Y.Z'"
	short_sha="${contract_sha:0:8}"

	tags="$(git ls-remote --tags "$REMOTE")" || fail "cannot list the tags of $REMOTE"

	# An annotated tag is listed twice: its own object, then `^{}` with the commit
	# it points at. A lightweight tag is listed once, with its commit.
	stable_tags="$(
		awk -v sha="$contract_sha" '$1 == sha { ref = $2; sub(/^refs\/tags\//, "", ref); sub(/\^\{\}$/, "", ref); print ref }' <<<"$tags" |
			grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -u -V || true
	)"
	if [ -z "$stable_tags" ]; then
		fail "release v$version needs the API contract v$release_minor.x, but the pinned contract commit $short_sha has no stable vX.Y.Z tag: pin a released contract"
	fi

	while IFS= read -r tag; do
		if [[ "$tag" =~ ^v([0-9]+)\.([0-9]+)\. ]] && [ "${BASH_REMATCH[1]}.${BASH_REMATCH[2]}" = "$release_minor" ]; then
			echo "API contract $tag ($short_sha) matches release v$version"
			return 0
		fi
	done <<<"$stable_tags"

	pinned="$(tr '\n' ' ' <<<"$stable_tags" | sed 's/ $//')"
	# The newest of the commit's tags, which may carry two (an unchanged contract).
	[[ "$(tail -n 1 <<<"$stable_tags")" =~ ^v([0-9]+)\.([0-9]+)\. ]]
	fail "release v$version and the pinned API contract $pinned ($short_sha) differ in major.minor: pin the contract v$release_minor.x, or release v${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.x"
}

# The public symbols of the SDK in $1, one per line: each export of its entry
# points (package.json's `exports`), then the public members of an exported
# class (static ones marked so) or object type and the literals of an exported
# union.
public_symbols() {
	node - "$1" "$REPO_ROOT" <<'JS'
const [sdk, repository] = process.argv.slice(2);
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require(require.resolve('typescript', { paths: [repository] }));

const { exports: subpaths } = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8'));
const entries = Object.entries(subpaths).map(([subpath, target]) => {
	const source = target.import.default.replace('./dist/', 'src/').replace(/\.js$/, '.ts');
	return [subpath, join(sdk, source)];
});
const program = ts.createProgram(
	entries.map(([, file]) => file),
	{
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
	},
);
const checker = program.getTypeChecker();

const restricted = ts.ModifierFlags.Private | ts.ModifierFlags.Protected;
const hidden = (member) =>
	member.escapedName.startsWith('__#') ||
	(member.declarations ?? []).some((node) => ts.getCombinedModifierFlags(node) & restricted);

function members(type) {
	if (type.isUnionOrIntersection()) return type.types.flatMap(members);
	if (type.isStringLiteral()) return [`'${type.value}'`];
	if (!(type.flags & ts.TypeFlags.Object)) return [];
	return checker.getPropertiesOfType(type).filter((m) => !hidden(m)).map((m) => m.name);
}

const typed = ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias;
for (const [subpath, file] of entries) {
	const module = checker.getSymbolAtLocation(program.getSourceFile(file));
	for (const exported of checker.getExportsOfModule(module)) {
		const alias = exported.flags & ts.SymbolFlags.Alias;
		const symbol = alias ? checker.getAliasedSymbol(exported) : exported;
		console.log(`${subpath} ${exported.name}`);
		if (!(symbol.flags & typed)) continue;
		for (const name of members(checker.getDeclaredTypeOfSymbol(symbol))) {
			console.log(`${subpath} ${exported.name}.${name}`);
		}
		if (!(symbol.flags & ts.SymbolFlags.Class)) continue;
		for (const name of members(checker.getTypeOfSymbol(symbol))) {
			if (name !== 'prototype') console.log(`${subpath} ${exported.name}.${name} (static)`);
		}
	}
}
JS
}

check_public_symbols() {
	local tags this last released current removed

	tags="$(git ls-remote --tags "$SDK_REMOTE")" || fail "cannot list the tags of $SDK_REMOTE"
	# The last release: the stable tag just before this version, in version order.
	this="v${version%%-*}"
	last="$(
		{
			sed -n 's|.*refs/tags/\(v[0-9]*\.[0-9]*\.[0-9]*\)$|\1|p' <<<"$tags"
			echo "$this"
		} | sort -u -V | awk -v this="$this" '$0 == this { print previous } { previous = $0 }'
	)"
	if [ -z "$last" ]; then
		echo "no release before v$version: no public symbol to compare"
		return 0
	fi
	[[ "$last" =~ ^v([0-9]+)\. ]]
	if [ "$release_major" -gt "${BASH_REMATCH[1]}" ]; then
		echo "v$version is a new major since $last: it may remove public symbols"
		return 0
	fi

	# The Release workflow runs this before `npm ci`.
	[ -d "$REPO_ROOT/node_modules/typescript" ] || (cd "$REPO_ROOT" && npm ci --no-audit --no-fund >&2)

	# A template: without one, macOS ignores TMPDIR.
	# Not local: the trap reads it when the script exits.
	work="$(mktemp -d "${TMPDIR:-/tmp}/poli-release-check.XXXXXX")"
	trap 'rm -rf "$work"' EXIT
	{
		git init -q "$work" &&
			git -C "$work" fetch -q --depth=1 "$SDK_REMOTE" "refs/tags/$last" &&
			git -C "$work" checkout -q FETCH_HEAD -- src package.json
	} || fail "cannot read the release $last of $SDK_REMOTE"
	# Sets: two parts of a union or intersection may share a member.
	released="$(public_symbols "$work" | LC_ALL=C sort -u)" || fail "cannot list the public symbols of $last"
	current="$(public_symbols "$REPO_ROOT" | LC_ALL=C sort -u)" || fail "cannot list the public symbols of v$version"

	removed="$(LC_ALL=C comm -23 <(echo "$released") <(echo "$current"))"
	if [ -n "$removed" ]; then
		fail "release v$version removes public symbols of $last, which takes a major bump:
$(sed 's/^/  /' <<<"$removed")"
	fi
	echo "no public symbol removed since $last"
}

[ "$#" -eq 0 ] || check_contract
check_public_symbols
