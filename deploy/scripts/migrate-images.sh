#!/bin/sh
# Entrypoint service `migrate` (deploy/docker-compose.yml, profile tools).
# Repo di-mount read-only di /src; disalin ke /tmp/w supaya `pnpm install` tidak
# mengotori folder repo di host. Semua argumen diteruskan ke scripts/migrate-images.ts.
set -eu

mkdir -p /tmp/w
cd /src
# Salin repo tanpa node_modules/.next (tar tersedia di image node:bookworm-slim).
tar --exclude=./node_modules --exclude=./.next --exclude=./.git -cf - . | tar -xf - -C /tmp/w
cd /tmp/w

export COREPACK_HOME=/tmp/corepack
corepack enable --install-directory /tmp/bin >&2
export PATH="/tmp/bin:$PATH"
corepack prepare pnpm@10.26.1 --activate >&2
pnpm install --frozen-lockfile >&2

exec pnpm exec tsx scripts/migrate-images.ts "$@"
