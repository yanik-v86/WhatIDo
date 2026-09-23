#!/bin/sh
ROOT="$(git rev-parse --show-toplevel)"
node "$ROOT/scripts/gen-version.js"