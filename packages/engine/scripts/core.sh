#!/bin/sh
# Builds the rules engine (crates/) for TypeScript to call, into packages/engine/core:
#   sh scripts/core.sh node [release|quick]    magicengine.node, for Node: the server, the simulator, tests
#   sh scripts/core.sh wasm                    magicengine.wasm, for the browser (needs `rustup target add wasm32-unknown-unknown`)
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
crates=$here/../../crates
mkdir -p "$here/core"
case "${1:-node}" in
node)
  profile=${2:-release}
  cargo build --manifest-path "$crates/Cargo.toml" -p magicengine-node --profile "$profile" --locked
  lib=$crates/target/$profile/libmagicengine_node.so
  [ -f "$lib" ] || lib=${lib%.so}.dylib
  # (Moved into place: a program that has the old one open keeps it.)
  cp "$lib" "$here/core/new.node" && mv "$here/core/new.node" "$here/core/magicengine.node"
  ls -l "$here/core/magicengine.node"
  ;;
wasm)
  cargo build --manifest-path "$crates/Cargo.toml" -p magicengine-wasm --profile wasm --target wasm32-unknown-unknown --locked
  cp "$crates/target/wasm32-unknown-unknown/wasm/magicengine_wasm.wasm" "$here/core/magicengine.wasm"
  ls -l "$here/core/magicengine.wasm"
  ;;
*)
  echo "node or wasm?" >&2
  exit 2
  ;;
esac
