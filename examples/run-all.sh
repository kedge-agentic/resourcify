#!/usr/bin/env bash
set -euo pipefail

EXAMPLE_DIR="$(cd "$(dirname "$0")/sop-refund" && pwd)"
EXAMPLE_REGISTRY="$(mktemp -d "${TMPDIR:-/tmp}/resourcify-example.XXXXXX")"
trap 'rm -rf -- "$EXAMPLE_REGISTRY"' EXIT

for script in run.sh serve.sh kg.sh answer.sh import-doc.sh; do
  bash "$EXAMPLE_DIR/$script" "$EXAMPLE_REGISTRY"
done
