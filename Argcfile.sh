#!/bin/bash
# @meta version 1.0.0
# @meta dotenv 
set -euo pipefail

# @cmd
# @option --port <port> Dev server port (default: 5173)
open-browser() {
  local port
  port="${argc_port:-5173}"
  until nc -z localhost "$port"; do
    sleep 1
  done
  xdg-open https://localhost:$port/
}

# @cmd
# @flag --browser Start browser
# @option --port <port> Dev server port (default: 5173)
run() {
  npm install
  if [[ "${argc_browser:-0}" == "1" ]]; then
    open-browser &
  fi
  npm run dev
}

eval "$(argc --argc-eval "$0" "$@")"
