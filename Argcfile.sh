#!/bin/bash
# @meta version 1.0.0
# @meta dotenv 
set -euo pipefail

# @cmd
# @flag --open Open browser
# @option --host=127.0.0.1 <HOST> Address to listen on (0.0.0.0 for all interfaces)
# @option --port=5173 <PORT> Dev server port
run() {
  npm install
  if [[ "${argc_open:-0}" == "1" ]]; then
    open_when_ready "https://localhost:$argc_port/"
  fi
  npm run dev -- --host "$argc_host" --port "$argc_port" --strictPort
}

source "$(dirname "${BASH_SOURCE[0]}")/lib/open-when-ready.sh"
eval "$(argc --argc-eval "$0" "$@")"
