#!/usr/bin/env bash
# Quick portable runner for Strava scrape
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# 1. Prefer local repo .venv if present
if [ -f "$DIR/.venv/bin/python" ]; then
    PYTHON_EXEC="$DIR/.venv/bin/python"
# 2. Check Trisan's shared dev venv if running on his machine
elif [ -f "/Users/trisanh/Documents/antigravity/homelab/trademe-sniper/.venv/bin/python" ]; then
    PYTHON_EXEC="/Users/trisanh/Documents/antigravity/homelab/trademe-sniper/.venv/bin/python"
# 3. Otherwise create/use a local .venv automatically
else
    if [ ! -d "$DIR/.venv" ]; then
        echo "Setting up local virtual environment and dependencies..."
        python3 -m venv "$DIR/.venv"
        "$DIR/.venv/bin/pip" install --quiet -r "$DIR/scraper/requirements.txt"
    fi
    PYTHON_EXEC="$DIR/.venv/bin/python"
fi

"$PYTHON_EXEC" "$DIR/scraper/main.py" "$@"
