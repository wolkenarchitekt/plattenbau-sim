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
    _open-browser &
  fi
  npm run dev -- --host "$argc_host" --port "$argc_port" --strictPort
}

_open-browser() {
  local host="$argc_host"
  case "$host" in
    127.0.0.1 | 0.0.0.0) host=localhost ;;
  esac
  until nc -z "$host" "$argc_port"; do
    sleep 1
  done
  xdg-open "https://$host:$argc_port/"
}

eval "$(argc --argc-eval "$0" "$@")"
