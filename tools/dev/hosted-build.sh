#!/usr/bin/env bash
# Builds the app the way the hosted copy is laid out: relative paths, and the card data and art under names a host that
# only serves certain file types will take.  tools/dev/hosted-build.sh OUT DB_DIR ART_DIR
#   DB_DIR   cards.json.gz and cards.meta.json (the `reports` branch, or `pnpm cards:build`'s output)
#   ART_DIR  the `art` branch: manifest.json and its packs
set -euo pipefail
out=$(mkdir -p "$1" && cd "$1" && pwd); db=$(cd "$2" && pwd); art=$(cd "$3" && pwd)
root=$(cd "$(dirname "$0")/../.." && pwd)
(cd "$root/apps/web" && BASE=./ npx vite build --outDir "$out" --emptyOutDir --logLevel warn)
rm -rf "$out/art" "$out/cards.json.gz" "$out"/coverage.* "$out/sw.js"
cp "$db/cards.json.gz" "$out/cards.db.wasm"
node -e '
  const fs = require("fs"); const [from, to] = process.argv.slice(1);
  fs.writeFileSync(to, JSON.stringify({ ...JSON.parse(fs.readFileSync(from, "utf8")), file: "cards.db.wasm" }));
' "$db/cards.meta.json" "$out/cards.meta.json"
# What the page is, for the host's own search.
about='A browser Magic: The Gathering table for one to four players on one screen, Commander first. The rules engine runs the game: turns, the stack, combat, triggers. Build or import a deck, then play it against a practice dummy, with every hand open, or by passing the device. Stained-glass light on a dark stone table, with animated spells and combat.'
sed -i "s|<title>MagicEngine</title>|<title>MagicEngine</title>\n    <meta name=\"claude:search\" content=\"$about\" />|" "$out/index.html"
mkdir "$out/art" && cp "$art/manifest.json" "$art"/*.wasm "$out/art/"
# Plain links: the page's own files come from its own origin.
sed -i 's/ crossorigin//g' "$out/index.html"
echo "$(find "$out" -type f | wc -l) files, $(du -sh "$out" | cut -f1)"
