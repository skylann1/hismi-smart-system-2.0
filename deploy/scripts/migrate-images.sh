#!/bin/sh
# Entrypoint service `migrate` (deploy/docker-compose.yml, profile tools).
# Repo di-mount read-only di /src; disalin ke /tmp/w supaya `pnpm install` tidak
# mengotori folder repo di host. Semua argumen diteruskan ke scripts/migrate-images.ts.
set -eu

mkdir -p /tmp/w
cd /src
# Salin repo tanpa node_modules/.next (tar tersedia di image node:bookworm-slim).
# deploy/.env tidak disalin: env sudah masuk lewat env_file, dan file itu 600 milik user host (uid beda).
tar --exclude=./node_modules --exclude=./.next --exclude=./.git --exclude=./deploy/.env -cf - . | tar -xf - -C /tmp/w
cd /tmp/w

export COREPACK_HOME=/tmp/corepack
# stdout harus bersih: output --dump adalah file backup JSON. Matikan notifier npm/pnpm,
# dan jalankan tsx langsung (bukan lewat `pnpm exec`) supaya tidak ada teks lain di stdout.
export npm_config_update_notifier=false
mkdir -p /tmp/bin
corepack enable --install-directory /tmp/bin >&2
export PATH="/tmp/bin:$PATH"
corepack prepare pnpm@10.26.1 --activate >&2
pnpm install --frozen-lockfile >&2

exec ./node_modules/.bin/tsx scripts/migrate-images.ts "$@"
