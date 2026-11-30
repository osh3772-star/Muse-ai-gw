#!/bin/sh
# Offline test suite — no browser, no network, no daemon required.
set -e
DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$DIR"
exec node --test tests/*.test.mjs
