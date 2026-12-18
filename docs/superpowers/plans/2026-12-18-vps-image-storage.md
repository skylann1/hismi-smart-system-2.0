# Pindah Gambar ke Disk VPS + Deploy Docker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gambar disimpan di disk VPS (bukan Supabase), celah auth ditutup, dan app jalan di VPS lewat Docker + Caddy bersama dengan pola yang sama seperti Rachel dan Access Monitoring.

**Architecture:** Modul `src/lib/storage.ts` menggantikan `lib/supabase/services.ts` dengan signature sama; file disajikan oleh route handler Next `/uploads/[...path]` dari `UPLOAD_DIR` (named volume Docker). Skrip `scripts/migrate-images.ts` memindahkan gambar lama dan menulis ulang URL di Firestore. Deploy: `Dockerfile` standalone + `deploy/docker-compose.yml` + `deploy/himsi.caddy`.

**Tech Stack:** Next.js 16 (App Router), TypeScript, pnpm 10, Firestore (`firebase`, `firebase-admin`), NextAuth v4, Docker Compose, Caddy, vitest (baru), tsx (baru).

**Spec:** `docs/superpowers/specs/2026-12-18-vps-image-storage-design.md`

## Global Constraints

- Firestore **tetap**; jangan mengganti database dan jangan menyentuh NextAuth selain yang disebut spec.
- Format URL gambar di Firestore: `/uploads/<folder>/<file>` (relatif). `UPLOAD_DIR` di container = `/data/uploads`; dev = `.local-uploads` (gitignored).
- Allowlist folder: `users`, `blog`, `divisi`, `paslon-ketua`, `paslon-wakil`, `payment-proofs`, `transaction-proofs`, `uploads`. Tipe: `jpeg`, `png`, `webp`, `gif` (diverifikasi dari magic bytes). Maks **5 MB** (`5 * 1024 * 1024`).
- `payment-proofs/` dan `transaction-proofs/` hanya untuk yang login; folder lain publik.
- Pola deploy meniru `/opt/rachel`: Node 22 `bookworm-slim`, standalone, user `nextjs` uid 1001, `expose: 3000`, alias jaringan `proxy` = `himsi-app`, `TZ: Asia/Jakarta`, `KEEP_ALIVE_TIMEOUT: "125000"`, `flush_interval -1`. Compose `name: himsi` (volume jadi `himsi_uploads`).
- Domain: `himsikaliabang.my.id` (apex) + `www.` redirect ke apex. Repo: `skylann1/hismi-smart-system-2.0`.
- **Jangan commit atau push tanpa izin user.** Setiap langkah "Commit" = tanya user dulu; `git add` hanya path yang disebut (working tree punya perubahan user di `withAuth.ts`). **Tiap langkah yang menyentuh VPS dikonfirmasi user dulu.** Jangan baca atau menampilkan isi `.env*`, `.env.local`, `deploy/.env`.
- Project lain di VPS (rachel, access-monitoring, icdss, proxy) tidak diubah; hanya menambah `/opt/proxy/sites/himsi.caddy`.
- Teks UI/pesan error berbahasa Indonesia, sesuai kode yang ada.

## Review Focus

1. File berekstensi/MIME `png` tapi isinya HTML/SVG/teks → ditolak (bukan disimpan). Tes: Task 1.
2. `folder` atau path berisi `..`, `%2e%2e`, `\`, absolut, atau null byte, pada upload, serve, dan `deleteImage` → ditolak dan tidak ada file di luar `UPLOAD_DIR` yang terbaca/terhapus. Tes: Task 1 dan 2.
3. Bukti bayar dibuka tanpa login, baik langsung maupun lewat `/_next/image` → 401; tetap tampil untuk user login. Tes: Task 2 (unit) dan Task 7 (nyata).
4. Dokumen Firestore dengan Timestamp, array, objek bersarang, dan URL di tengah teks (isi blog) → tipe tidak rusak, URL tertulis ulang. Tes: Task 5.
5. Migrasi dijalankan ulang, atau satu file Supabase 404 → idempoten, dan tidak ada URL yang ditulis ulang sebelum **semua** file terunduh. Tes: Task 5.

---

### Task 1: Test runner dan modul `storage.ts`

**Files:**
- Create: `vitest.config.ts`, `src/lib/storage.ts`, `src/lib/storage.test.ts`
- Modify: `package.json` (devDependencies), `.gitignore` (tambah `.local-uploads/`)

**Interfaces:**
- Produces (dipakai Task 2, 3, 5):
  - `export const UPLOAD_FOLDERS: readonly string[]`, `export const PRIVATE_FOLDERS: readonly string[]` (`payment-proofs`, `transaction-proofs`), `export const MAX_IMAGE_BYTES: number`
  - `export function getUploadDir(): string` (env `UPLOAD_DIR`, default `<cwd>/.local-uploads`)
  - `export function detectImageType(buf: Buffer): "jpg" | "png" | "webp" | "gif" | null`
  - `export function resolveUploadPath(segments: string[]): string | null` (segments = bagian setelah `/uploads/`, mis. `["users","1.png"]`; `null` bila tidak valid atau keluar dari `UPLOAD_DIR`; hanya folder allowlist; nama file hanya `[A-Za-z0-9._-]`)
  - `export function uploadImage(file: File, folder?: string): Promise<{ success: boolean; url?: string; error?: string }>` (default folder `"users"`, bentuk hasil sama dengan fungsi lama supaya caller yang melakukan `const { url } = await uploadImage(...)` tetap jalan)
  - `export function deleteImage(urlOrPath: string, _bucket?: string): Promise<{ success: boolean; message?: string; error?: string }>` (param kedua diabaikan; caller lama masih mengirim `"images"`)

- [ ] **Step 1: Buat branch dan catat baseline.** `git switch -c feat/vps-storage-deploy`. Jalankan `pnpm exec tsc --noEmit` dan `pnpm build`; simpan jumlah error tipe dan apakah build gagal. Jika `pnpm build` gagal karena error tipe lama (lihat `tsc_output.txt`), catat daftarnya; Task 6 memperbaikinya.
- [ ] **Step 2: Pasang tooling.** `pnpm add -D vitest tsx`. Buat `vitest.config.ts`: environment `node`, `include: ["src/**/*.test.ts", "scripts/**/*.test.ts"]`, alias `@` -> `./src`. Tambah script `"test": "vitest run"`.
- [ ] **Step 3: Tulis tes yang gagal** di `src/lib/storage.test.ts` (set `process.env.UPLOAD_DIR` ke folder temp via `fs.mkdtempSync` di `beforeEach`):
  - `detectImageType` mengenali header PNG (`89 50 4E 47`), JPEG (`FF D8 FF`), GIF (`GIF89a`), WEBP (`RIFF....WEBP`), dan mengembalikan `null` untuk `"<html>"` dan buffer kosong.
  - `uploadImage` dengan PNG valid di folder `users` -> `success: true`, `url` cocok `^/uploads/users/\d+-[a-z0-9]+\.png$`, dan file ada di `UPLOAD_DIR/users/`.
  - `uploadImage` menolak: folder `"../etc"` dan folder tak dikenal (`success: false`, error berisi `"Folder"`); file 5 MB + 1 byte (`error` berisi `"5 MB"`); file bernama `a.png` bertipe MIME `image/png` tapi isinya `"<script>"` (`error` berisi `"Tipe file"`).
  - `resolveUploadPath` mengembalikan `null` untuk `["users","..","x"]`, `["users","%2e%2e","x"]`, `["users","a\\b.png"]`, `["users","a\0.png"]`, `["secret","a.png"]`, `["users"]`; mengembalikan path di dalam `getUploadDir()` untuk `["users","1.png"]`.
  - `deleteImage("/uploads/users/<file>")` menghapus file yang ada; `deleteImage("/uploads/../../etc/passwd")` -> `success: false` dan tidak ada file yang berubah; `deleteImage("https://x.supabase.co/storage/v1/object/public/images/users/1.png")` -> `success: false` tanpa melempar error.
- [ ] **Step 4: Jalankan** `pnpm test src/lib/storage.test.ts`. Expected: FAIL (modul belum ada).
- [ ] **Step 5: Implementasi `src/lib/storage.ts`** sesuai Interfaces. Nama file: `${Date.now()}-${randomBytes(4).toString("hex")}.${ext}` dengan ext dari `detectImageType`. Tulis dengan `fs.promises.mkdir(..., { recursive: true })` lalu `writeFile`. Jangan percaya `file.type` atau nama file.
- [ ] **Step 6: Jalankan tes lagi.** Expected: PASS semua.
- [ ] **Step 7: Commit** (tanya user): `git add vitest.config.ts package.json pnpm-lock.yaml .gitignore src/lib/storage.ts src/lib/storage.test.ts` -> `feat(storage): add local disk image storage module`.

### Task 2: Route handler penyaji `/uploads/[...path]`

**Files:**
- Create: `src/app/uploads/[...path]/route.ts`, `src/app/uploads/[...path]/route.test.ts`

**Interfaces:**
- Consumes: `resolveUploadPath`, `PRIVATE_FOLDERS`, `detectImageType` dari `@/lib/storage`; `getToken` dari `next-auth/jwt` (secret `process.env.NEXT_AUTH_SECRET_TOKEN`, sama seperti `withAuth.ts`).
- Produces: `export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response>`

- [ ] **Step 1: Tulis tes** (mock `next-auth/jwt`): file publik ada -> 200, header `Content-Type: image/png` (dari `detectImageType`, bukan ekstensi) dan `Cache-Control: public, max-age=31536000, immutable`; path tidak valid atau file tidak ada -> 404; folder `payment-proofs` tanpa token -> 401, dengan token -> 200 dan `Cache-Control: private, max-age=3600`; `["users","..","x"]` -> 404 tanpa membaca disk.
- [ ] **Step 2: Jalankan tes.** Expected: FAIL.
- [ ] **Step 3: Implementasi `GET`.** Baca file ke `Buffer` dan kembalikan `new Response(buf, { headers })`. Tambahkan `X-Content-Type-Options: nosniff`.
- [ ] **Step 4: Jalankan tes.** Expected: PASS.
- [ ] **Step 5: Commit** (tanya user): `feat(storage): serve uploaded images via /uploads route`.

### Task 3: Alihkan semua pemanggil ke `storage.ts`

**Files:**
- Modify: `src/app/dashboard/api/upload/route.ts` (ganti Supabase dengan `uploadImage` dari `@/lib/storage`; validasi gagal -> status 400 dengan `{ success: false, message }`; bentuk sukses tetap `{ success: true, url }`)
- Modify (hanya baris import `@/lib/supabase/services` -> `@/lib/storage`): `src/app/dashboard/api/anggota/edit/[id]/route.ts`, `.../anggota/tambah-anggota/route.ts`, `.../pemilu/paslon/delete/route.ts`, `.../pemilu/paslon/edit/route.ts`, `.../pemilu/paslon/tambah/route.ts`, `.../publikasi/blog/edit/route.ts`, `.../publikasi/blog/tambah/route.ts`, `.../publikasi/bph/edit/route.ts`, `.../publikasi/divisi/[divisi]/edit/route.ts`
- Test: `src/app/dashboard/api/upload/route.test.ts`

**Interfaces:** Consumes `uploadImage`, `deleteImage` dari Task 1. Tidak ada signature baru.

- [ ] **Step 1: Tes** `POST` dengan `FormData` (PNG valid, folder `payment-proofs`) -> 200 dan `url` diawali `/uploads/payment-proofs/`; folder `../x` -> 400; tanpa file -> 400.
- [ ] **Step 2: Jalankan tes.** Expected: FAIL.
- [ ] **Step 3: Ubah `upload/route.ts`** dan ke-9 import di atas.
- [ ] **Step 4: Verifikasi.** `pnpm test`, `pnpm exec tsc --noEmit` (tidak ada error baru dibanding baseline Task 1), dan `grep -rn "lib/supabase\|@supabase" src --include=*.ts --include=*.tsx` hanya menyisakan isi folder `src/lib/supabase/` sendiri.
- [ ] **Step 5: Commit** (tanya user): `refactor: use local storage module instead of Supabase`.

### Task 4: Tutup celah auth

**Files:**
- Delete: `src/app/api/anggota/route.ts` (perubahan belum-commit user ikut hilang; fungsinya duplikat `/dashboard/api/anggota` dan tidak dipanggil siapa pun), `src/app/api/test/route.ts`, `src/app/dashboard/api/debug/users/route.ts`. **Jangan** hapus `src/app/api/anggota/[divisi]/route.ts` (sudah membuang `password`, dipakai halaman publik).
- Create: `src/lib/utils/sanitizeUser.ts`, `src/lib/utils/sanitizeUser.test.ts`
- Modify: `src/app/dashboard/api/anggota/route.ts` (GET: buang `password` pada hasil `?id=` maupun daftar), `src/app/dashboard/api/pemilu/vote/route.ts`
- Test: `src/app/dashboard/api/pemilu/vote/route.test.ts`

**Interfaces:**
- Produces: `export function omitPassword<T extends { password?: unknown }>(user: T): Omit<T, "password">`
- Consumes: `getToken` (`token.id` = id dokumen Firestore, diset di callback `jwt` `[...nextauth]/route.ts`), `submitVote`, `checkUserVoted`, `getPemiluConfig` dari `@/lib/firebase/services`.

- [ ] **Step 1: Tes `omitPassword`:** menghapus `password`, tidak memutasi input, field lain utuh.
- [ ] **Step 2: Tes vote** (mock `next-auth/jwt` dan service): tanpa token -> 401 dan `submitVote` tidak dipanggil; dengan token `id: "abc"` dan body `userId: "orang-lain"` -> `submitVote` dipanggil dengan `"abc"`, bukan `"orang-lain"`; voting ditutup -> 403; sudah vote -> 403.
- [ ] **Step 3: Jalankan tes.** Expected: FAIL.
- [ ] **Step 4: Implementasi** `omitPassword`; pakai di `dashboard/api/anggota/route.ts`; ubah `vote/route.ts` mengambil `userId` dari token (body `userId` diabaikan). Hapus ketiga route di atas dengan `git rm` atau `rm`. Konfirmasi dulu dengan `grep` bahwa tidak ada pemanggil `/api/anggota"`, `/api/test` atau `debug/users` di `src/`, dan tidak ada komponen yang membaca `.password` dari respons.
- [ ] **Step 5: Verifikasi.** `pnpm test`; `pnpm exec tsc --noEmit` tanpa error baru.
- [ ] **Step 6: Commit** (tanya user; jangan ikutkan perubahan `withAuth.ts` milik user kecuali dia minta): `fix(security): close unauthenticated user listing, strip password hash, bind vote to session`.

### Task 5: Skrip migrasi gambar

**Files:**
- Create: `scripts/migrate-images.ts`, `scripts/migrate-lib.ts`, `scripts/migrate-lib.test.ts`

**Interfaces:**
- Produces (`scripts/migrate-lib.ts`, murni dan bisa dites):
  - `export const SUPABASE_PREFIX = "https://pntnyljcwkjztwucjznw.supabase.co/storage/v1/object/public/images/"`
  - `export function rewriteValue(value: unknown): { value: unknown; files: string[] }` (ganti setiap `SUPABASE_PREFIX` menjadi `/uploads/` di string, array, dan plain object secara rekursif; objek non-plain seperti `Timestamp`/`Date` dikembalikan **apa adanya (referensi sama)**; `files` = path relatif unik, mis. `users/1761.png`, urutan kemunculan)
  - `export async function downloadAll(files: string[], outDir: string, fetchFn: typeof fetch): Promise<{ ok: string[]; failed: { file: string; reason: string }[] }>` (lewati file yang sudah ada dengan ukuran sama dengan `content-length`; status non-2xx -> `failed`; tulis lewat file sementara lalu `rename`)
- `scripts/migrate-images.ts` (CLI; `pnpm tsx --env-file=<file> scripts/migrate-images.ts [--dump | --apply --backup-file <path>]`): memakai `firebase-admin` (`@/lib/firebase/firebaseAdmin`, atau inisialisasi sendiri dengan env yang sama) karena `listCollections()` rekursif tidak ada di SDK klien. Default = dry-run.

- [ ] **Step 1: Tes `rewriteValue`:** string polos; string yang menyisipkan URL di tengah teks panjang; array bersarang; objek bersarang `{ gambar1: <url> }`; `Date` di dalam objek yang ikut berubah tetap instance yang sama; nilai tanpa URL -> `files: []` dan isi tidak berubah; dua URL sama -> satu entri di `files`.
- [ ] **Step 2: Tes `downloadAll`** dengan `fetchFn` palsu: semua 200 -> semua `ok`, file tertulis; satu 404 -> muncul di `failed` dan **tidak** ada file setengah-jadi (`.tmp`) tersisa; dijalankan dua kali -> pemanggilan kedua tidak mengunduh ulang file yang ukurannya sama.
- [ ] **Step 3: Jalankan tes.** Expected: FAIL.
- [ ] **Step 4: Implementasi `migrate-lib.ts`.**
- [ ] **Step 5: Implementasi CLI.** Alur: (a) scan semua collection + subcollection rekursif; (b) hitung per collection jumlah dokumen berubah dan jumlah file unik; (c) dry-run berhenti di sini dan mencetak ringkasan (tanpa mencetak isi dokumen); (c2) `--dump` mencetak seluruh isi Firestore sebagai JSON ke **stdout** (pesan status ke stderr) lalu keluar, supaya shell host yang membuat file backup dengan pemilik yang benar; (d) `--apply` wajib `--backup-file <path>` yang **sudah ada dan tidak kosong** (jika tidak, keluar dengan error sebelum melakukan apa pun), lalu `downloadAll` ke `UPLOAD_DIR`; **jika `failed` tidak kosong, cetak daftar dan keluar tanpa mengubah Firestore**; (e) baru update dokumen per **field top-level yang berubah** (`docRef.update({ [field]: newValue })`, batch maks 400) supaya field lain dan tipenya tidak tersentuh; (f) cetak ringkasan akhir.
- [ ] **Step 6: Jalankan tes.** Expected: PASS. Lalu `pnpm tsx --env-file=.env.local scripts/migrate-images.ts` (dry-run, `UPLOAD_DIR=.local-uploads`) dan laporkan angkanya ke user. Jangan `--apply` dari laptop.
- [ ] **Step 7: Commit** (tanya user): `feat(scripts): add one-off Supabase->local image migration`.

### Task 6: File Docker dan deploy

**Files:**
- Modify: `next.config.ts` (tambah `output: "standalone"`; `remotePatterns` Supabase **dibiarkan**)
- Create: `Dockerfile`, `.dockerignore`, `deploy/docker-compose.yml`, `deploy/app.env.example`, `deploy/himsi.caddy`, `deploy/scripts/deploy.sh`, `deploy/scripts/backup.sh`, `deploy/scripts/migrate-images.sh`, `deploy/README.md`
- Modify (hanya jika Task 1 Step 1 menemukan build gagal): file dengan error tipe lama agar `pnpm build` lulus.

**Interfaces:** Produces image `himsi-app:latest`, service `app` (alias `himsi-app`), service `migrate` (profile `tools`), volume `himsi_uploads`.

- [ ] **Step 1: `Dockerfile`** meniru Rachel (tiga stage). Beda: `corepack enable` + `pnpm install --frozen-lockfile` (salin `package.json`, `pnpm-lock.yaml`, `.npmrc`); build arg `NEXT_PUBLIC_BASE_URL` dan semua `NEXT_PUBLIC_FIREBASE_*` (6 variabel) dijadikan `ENV` sebelum `pnpm build`; stage runner: `mkdir -p /data/uploads && chown nextjs:nodejs /data/uploads`, `ENV UPLOAD_DIR=/data/uploads`. (`bcrypt` native tidak di-import di `src`, hanya `bcryptjs`, jadi blokir build-script pnpm 10 aman; cek ulang dengan `grep`.)
- [ ] **Step 2: `.dockerignore`** memuat minimal: `.env*`, `deploy/.env`, `exports`, `database_schema.*`, `tsc_output.txt`, `node_modules`, `.next`, `.git`, `docs`, `.local-uploads`, `.claude`, `graphify-out`, `*.tsbuildinfo`.
- [ ] **Step 3: `deploy/docker-compose.yml`** sesuai Global Constraints. `build.context: ..`, `build.args` dari `${NEXT_PUBLIC_*}`, `env_file: .env`, `volumes: [himsi_uploads:/data/uploads]`, jaringan `proxy` external. Service `migrate`: `profiles: [tools]`, `image: node:22-bookworm-slim`, `user: "1001:1001"`, `env_file: .env`, `environment: { HOME: /tmp, UPLOAD_DIR: /data/uploads }`, `volumes: [../:/src:ro, himsi_uploads:/data/uploads, /opt/backups/himsi:/backup:ro]`, `entrypoint: ["sh", "/src/deploy/scripts/migrate-images.sh"]`. `migrate-images.sh`: `cp -r /src /tmp/w` (kecuali `node_modules` dan `.next`), `corepack enable`, `pnpm install --frozen-lockfile`, lalu `pnpm tsx scripts/migrate-images.ts "$@"`.
- [ ] **Step 4: `deploy/app.env.example`** (nama tanpa awalan `.env`, supaya tidak terblokir `.gitignore`): kunci saja, tanpa nilai: `NEXT_AUTH_SECRET_TOKEN`, `NEXTAUTH_URL=https://himsikaliabang.my.id`, `NEXT_PUBLIC_BASE_URL=https://himsikaliabang.my.id`, `NEXT_PUBLIC_FIREBASE_API_KEY`, `..._AUTH_DOMAIN`, `..._PROJECT_ID`, `..._STORAGE_BUCKET`, `..._MESSAGING_SENDER_ID`, `..._APP_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (catatan: satu baris, `\n` literal).
- [ ] **Step 5: `deploy/himsi.caddy`:** blok `himsikaliabang.my.id` (`encode zstd gzip`; `reverse_proxy himsi-app:3000 { flush_interval -1 }`) dan blok `www.himsikaliabang.my.id` dengan `redir https://himsikaliabang.my.id{uri} permanent`.
- [ ] **Step 6: Skrip.** `deploy.sh` identik dengan Rachel (`git pull --ff-only`, `cd deploy`, `docker compose up -d --build`, `docker image prune -f`, `docker compose ps`). `backup.sh`: `set -euo pipefail`, `umask 077`, `docker run --rm -u "$(id -u):$(id -g)" -v himsi_uploads:/data:ro -v /opt/backups/himsi:/out alpine tar czf /out/uploads-$STAMP.tar.gz -C /data .`, hapus `uploads-*.tar.gz` lebih tua dari `BACKUP_KEEP_DAYS` (default 14).
- [ ] **Step 7: `deploy/README.md`** singkat: urutan langkah Task 7 dan perintah harian (deploy, log, backup, restore).
- [ ] **Step 8: Verifikasi lokal.** `pnpm build` lulus dan `.next/standalone/server.js` ada; `bash -n` pada ketiga skrip `.sh`; `docker compose -f deploy/docker-compose.yml config` bila Docker ada di laptop (kalau tidak ada, dilewati dan diuji di VPS).
- [ ] **Step 9: Commit** (tanya user): `feat(deploy): add Docker/Caddy deployment files`.

### Task 7: Deploy ke VPS (manual, tiap langkah dikonfirmasi user)

**Files:** tidak ada perubahan di repo. Server: `deploy@177.202.254.146`.

- [ ] **Step 1 (user): push branch ke GitHub dan merge ke `main`** (atau beri tahu agent untuk push). Clone di VPS mengambil `main`.
- [ ] **Step 2 (user, sebagai root):** `install -d -o deploy -g deploy /opt/himsi-smart-system`.
- [ ] **Step 3:** di VPS (setelah konfirmasi) `ssh-keygen -t ed25519 -N "" -f ~/.ssh/github_himsi`; tambahkan `Host github-himsi` (IdentityFile itu) ke `~/.ssh/config` dengan pola `github-access-monitoring`; **user** menambahkan `.pub` sebagai Deploy key read-only di GitHub repo; lalu `git clone git@github-himsi:skylann1/hismi-smart-system-2.0.git /opt/himsi-smart-system`; `mkdir -p /opt/backups/himsi`.
- [ ] **Step 4 (user):** `cp deploy/app.env.example deploy/.env`, isi nilai, `chmod 600 deploy/.env`. Agent tidak membaca file ini.
- [ ] **Step 5:** `cd /opt/himsi-smart-system/deploy && docker compose up -d --build`. Expected: `docker compose ps` menunjukkan `app` Up. Uji dari dalam container: `docker compose exec app node -e "fetch('http://localhost:3000/').then(r=>console.log(r.status))"` -> `200`.
- [ ] **Step 6: Migrasi dry-run:** `docker compose --profile tools run --rm migrate`. Tampilkan angka ke user (dokumen berubah, file unik). Lalu **backup:** `umask 077; docker compose --profile tools run --rm -T migrate --dump > /opt/backups/himsi/firestore-$(date -u +%Y%m%d-%H%M%S).json` (file dimiliki `deploy`, bukan root). Lalu **apply:** `docker compose --profile tools run --rm migrate --apply --backup-file /backup/<nama-file-tadi>`. Expected: ringkasan tanpa `failed`.
- [ ] **Step 7: Uji gambar sebelum domain hidup:** `docker compose exec app node -e "fetch('http://localhost:3000/uploads/<folder>/<file-nyata>').then(r=>console.log(r.status,r.headers.get('content-type')))"` -> `200 image/...`; lalu lewat optimizer `/_next/image?url=%2Fuploads%2F<folder>%2F<file>&w=256&q=75` -> `200`. Bukti bayar tanpa cookie -> `401`.
- [ ] **Step 8: Caddy (mengubah proxy bersama, konfirmasi dulu):** salin `deploy/himsi.caddy` ke `/opt/proxy/sites/himsi.caddy`; `cd /opt/proxy && docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile`; hanya jika valid, `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`. Cek `curl -I https://himsikaliabang.my.id` -> `200` dan sertifikat valid; `https://www.` -> 301 ke apex.
- [ ] **Step 9: Smoke test oleh user di browser:** login, buka Anggota, Publikasi (blog/divisi), Pemilu (vote sebagai guest), Keuangan (unggah bukti bayar lalu lihat sebagai bendahara), unggah foto anggota baru. Pastikan bukti bayar yang sudah ada tampil saat login (Review Focus 3).
- [ ] **Step 10: Jalankan migrasi `--apply` sekali lagi** (menangkap upload yang masuk di antara), lalu pasang cron backup: tambahkan **satu baris** `0 19 * * * bash /opt/himsi-smart-system/deploy/scripts/backup.sh >> /opt/backups/himsi/backup.log 2>&1` ke crontab `deploy` tanpa mengubah baris lain (`crontab -l` dulu, simpan hasilnya, lalu append); jalankan `backup.sh` sekali manual dan pastikan `uploads-*.tar.gz` terbentuk.

### Task 8: Pembersihan Supabase (nanti, setelah masa rollback; minta user dulu)

**Files:**
- Delete: `src/lib/supabase/` (seluruh folder), `scripts/migrate-images.ts`, `scripts/migrate-lib.ts` (+ tesnya), service `migrate` di `deploy/docker-compose.yml`, `deploy/scripts/migrate-images.sh`
- Modify: `package.json` (hapus `@supabase/ssr`, `@supabase/supabase-js`, `supabase`; `tsx` boleh dihapus), `next.config.ts` (hapus `remotePatterns` Supabase), `deploy/app.env.example` bila memuat variabel Supabase

- [ ] **Step 1:** pastikan `grep -rn "supabase" src deploy next.config.ts package.json` tinggal yang akan dihapus, dan Firestore tidak lagi memuat URL `supabase.co` (skrip dry-run terakhir melaporkan 0 file).
- [ ] **Step 2:** hapus file dan dependency di atas; `pnpm install`; `pnpm test`; `pnpm build` lulus.
- [ ] **Step 3: Commit dan deploy** (tanya user): `chore: remove Supabase`, lalu `bash /opt/himsi-smart-system/deploy/scripts/deploy.sh`. User boleh menghapus project Supabase setelah semuanya stabil.

---

## Self-review (dijalankan saat menulis)

- **Cakupan spec:** storage module, serve route, validasi, akses bukti bayar, migrasi + backup + all-or-nothing, Docker/compose/Caddy/deploy/backup, urutan cutover, penutupan celah auth (termasuk vote), dan pembersihan Supabase masing-masing punya task. Revisi named volume dan `remotePatterns` ditunda sudah masuk spec.
- **Konsistensi nama:** `uploadImage`, `deleteImage`, `resolveUploadPath`, `PRIVATE_FOLDERS`, `getUploadDir`, `rewriteValue`, `downloadAll`, `SUPABASE_PREFIX` dipakai sama di semua task.
- **Di luar lingkup (usul tindak lanjut):** route `/dashboard/api/*` (mis. `anggota/delete`) belum dibatasi per role oleh middleware; hanya halaman yang dibatasi.
