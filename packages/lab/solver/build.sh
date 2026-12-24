#!/bin/sh
# builds the solver: natively for the long runs, and as WebAssembly for a page
#   sh build.sh OUTDIR [native|wasm|both]
set -e
cd "$(dirname "$0")"
out=${1:-../dist}; what=${2:-both}
mkdir -p "$out"
[ "$what" = wasm ] || ${CC:-cc} -O3 -march=native -o "$out/solver" main.c
[ "$what" = native ] || clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--export=config -Wl,--export=load -Wl,--export=args -Wl,--export=results \
  -Wl,--export=value -Wl,--export=tell -Wl,--export=told -Wl,--export=visited -Wl,-z,stack-size=4194304 -Wl,--initial-memory=134217728 -o "$out/solver.wasm" solver.c
