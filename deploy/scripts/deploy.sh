#!/usr/bin/env bash
# Update aplikasi ke commit terbaru di main: pull -> build image -> restart.
# Pakai (dari mana saja):  bash /opt/himsi-smart-system/deploy/scripts/deploy.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_DIR"
git pull --ff-only
cd deploy
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
