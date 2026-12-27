# open-when-ready.sh: open a dev server's page in the browser once it is up.
#
# Source this file once, before the eval line:
#
#   source "$(dirname "${BASH_SOURCE[0]}")/lib/open-when-ready.sh"
#
# and call open_when_ready just before starting the server in the foreground:
#
#   # @cmd Run the dev server
#   # @flag -o --open Open the app in the browser once the server is up
#   # @option --port=8000 <PORT> Dev server port
#   run() {
#       if [[ -n "${argc_open:-}" ]]; then
#           open_when_ready "http://localhost:$argc_port/"
#       fi
#       uv run manage.py runserver "$argc_port"
#   }
#
# Pass localhost whatever address the server listens on (127.0.0.1, 0.0.0.0):
# that keeps one origin, so cookies, logins and granted permissions carry over.

# open_when_ready URL [SECONDS]: return at once; in the background, wait until
# URL answers, then open it in the browser. Any HTTP answer counts, so an error
# page opens too. Give up when the calling script ends first (the server
# stopped, failed to start, or got Ctrl+C), or after SECONDS (default 120).
open_when_ready() {
    local url=$1 seconds=${2:-120} script=$$
    (
        deadline=$((SECONDS + seconds))
        # -k: dev servers use self-signed certificates. --noproxy: curl would
        # send even localhost to $http_proxy.
        until curl -sk --noproxy '*' --max-time 2 -o /dev/null "$url"; do
            kill -0 "$script" 2>/dev/null || exit 0
            if ((SECONDS >= deadline)); then
                echo "open_when_ready: no answer from $url after ${seconds}s" >&2
                exit 0
            fi
            sleep 0.5
        done
        _open_url "$url"
    ) &
}

# _open_url URL: open URL with $BROWSER if it is set, else the default browser.
_open_url() {
    if [[ -n "${BROWSER:-}" ]]; then
        set -- "$BROWSER" "$1"
    elif command -v xdg-open >/dev/null; then
        set -- xdg-open "$1" # Linux, BSD
    elif command -v open >/dev/null; then
        set -- open "$1" # macOS
    else
        echo "Open $1 in your browser." >&2
        return 0
    fi
    # A browser that is not running yet would otherwise start in this script's
    # process group, and quit with the server on Ctrl+C or a closed terminal.
    if command -v setsid >/dev/null; then
        set -- setsid "$@"
    fi
    "$@" </dev/null &>/dev/null &
}
