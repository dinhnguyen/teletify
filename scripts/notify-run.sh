#!/usr/bin/env bash
set -euo pipefail
: "${TELETIFY_URL:?}" "${TELETIFY_TOKEN:?}"

args=(-sS -X POST "${TELETIFY_URL}/ingest"
  -H "X-Source-Token: ${TELETIFY_TOKEN}"
  --data-binary @-
  -w '\n%{http_code}\n')

if [ -n "${TELETIFY_PARSE_MODE:-}" ]; then
  args+=(-H "X-Parse-Mode: ${TELETIFY_PARSE_MODE}")
fi

curl "${args[@]}"
