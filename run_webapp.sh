#!/usr/bin/env sh
# KhaboKi web app launcher (macOS / Linux): sh run_webapp.sh
HERE="$(cd "$(dirname "$0")" && pwd)"
export RUCHI_MODEL_DIR="$HERE/model/BFRS-DR"
export RUCHI_LIVE_PROVIDERS="${RUCHI_LIVE_PROVIDERS:-1}"
export RUCHI_PORT="${RUCHI_PORT:-4173}"
PY="$(command -v python3 || command -v python)"
[ -z "$PY" ] && { echo "Python 3.10+ is required."; exit 1; }
"$PY" -c "import torch, transformers, safetensors, numpy" 2>/dev/null || "$PY" -m pip install -r "$HERE/requirements.txt" || exit 1
echo "Starting KhaboKi on http://localhost:$RUCHI_PORT  (Ctrl+C to stop)"
exec "$PY" "$HERE/webapp/server.py"
