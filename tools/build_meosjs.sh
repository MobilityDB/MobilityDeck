#!/usr/bin/env bash
# Build the MEOS.js the pages import, at the commit below, into vendor/meos.js,
# the package that package.json names. It needs git, npm and Docker, which
# compiles MEOS to WebAssembly. A build of the same commit is kept.
#
#   npm run meosjs

set -euo pipefail

# The MEOS.js commit the pages are written for
MEOSJS_COMMIT=94eb1ad1039823019a627ce0670ed3a7a220c450

cd "$(dirname "$0")/.."
target=vendor/meos.js

if [ "$(cat "$target/COMMIT" 2>/dev/null)" = "$MEOSJS_COMMIT" ]; then
	echo "$target is MEOS.js $MEOSJS_COMMIT already"
	exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git init -q "$work/src"
git -C "$work/src" fetch -q --depth 1 https://github.com/MobilityDB/MEOS.js.git "$MEOSJS_COMMIT"
git -C "$work/src" checkout -q FETCH_HEAD

# The module embeds the MobilityDB commit its bindings were generated from
mobilitydb=$(grep -o -E '`[0-9a-f]{40}`' "$work/src/GAP-LEDGER.md" | tr -d '`')
docker build --build-arg "MOBILITYDB_COMMIT=$mobilitydb" \
	--output "type=local,dest=$work/src/wasm" --target wasm "$work/src"

(cd "$work/src" && npm ci && npm pack --pack-destination "$work")

rm -rf "$target"
mkdir -p "$target"
tar -xzf "$work"/meos.js-*.tgz -C "$target" --strip-components=1
# npm reads a linked package as a project: without these it neither installs its
# development packages nor runs its scripts
(cd "$target" && npm pkg delete devDependencies scripts)
echo "$MEOSJS_COMMIT" > "$target/COMMIT"
echo "$target is MEOS.js $MEOSJS_COMMIT, over MobilityDB $mobilitydb"
