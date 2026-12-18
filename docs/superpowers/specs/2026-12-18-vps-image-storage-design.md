# Pindah Penyimpanan Gambar: Supabase Storage -> Disk VPS

Status: **disetujui user (2026-12-18)**. Termasuk: penutupan celah auth sebelum cutover masuk lingkup, dan setiap langkah di VPS dikonfirmasi user dulu. Belum ada kode yang diubah.

## Tujuan dan alasan
App akan dipindah ke VPS (`himsikaliabang.my.id`). Firestore tetap dipakai. Supabase dipakai **hanya untuk Storage gambar**, jadi dibuang dan gambar disimpan di disk VPS, tanpa biaya layanan luar dan tanpa Firebase Storage (berbayar).

## Non-goals
- Tidak mengganti Firestore dan tidak mengubah NextAuth.
- Tidak membuat image CDN atau S3/MinIO.
- Tidak mengubah project lain di VPS (rachel, access-monitoring, icdss, proxy). Hanya **menambah** satu file site Caddy.

## Anti-goal (dianggap gagal walau "jalan")
- Ada gambar lama yang hilang atau rusak (foto anggota, cover blog, bukti bayar).
- Firestore ter-update URL-nya padahal file belum ada di disk.

## Kondisi sekarang (hasil baca kode)
- Upload lewat 2 jalur: `/dashboard/api/upload` (dipakai client untuk bukti bayar dan bukti transaksi) dan `uploadImage`/`deleteImage` di `src/lib/supabase/services.ts` (dipakai 9 route server).
- Folder: `users`, `blog`, `divisi`, `paslon-ketua`, `paslon-wakil`, `payment-proofs`, `transaction-proofs`, `uploads`.
- URL tersimpan utuh di Firestore: `https://pntnyljcwkjztwucjznw.supabase.co/storage/v1/object/public/images/<folder>/<file>` (±500 kemunculan di export).
- `lib/supabase/client.ts`, `server.ts`, `middleware.ts` tidak di-import siapa pun (mati).
- 42 file memakai `next/image`.

## Pendekatan yang dipertimbangkan
1. **Tetap Supabase.** Ditolak: user mau Supabase diganti.
2. **Disk VPS (dipilih).** Gratis, satu tempat, perubahan kode kecil.
3. **MinIO / R2.** Ditolak: berlebihan untuk skala ±ratusan file.

## Desain (pendekatan 2)

**Penyimpanan.** File ditulis ke folder `UPLOAD_DIR` (env var). Produksi: di dalam container `/data/uploads`, yang menjadi **named volume** Docker `himsi_uploads` (pola Access Monitoring; aman saat rebuild). Dockerfile membuat `/data/uploads` milik user `nextjs` (uid 1001) sehingga volume mewarisi kepemilikan itu. *Revisi: semula bind mount `/opt/himsi-data/uploads`, tapi user `deploy` tidak punya sudo sehingga tidak bisa membuat folder milik uid 1001.* Dev: folder lokal `.local-uploads` (di-gitignore), di luar `public/`.

**Penyajian.** Route handler Next `src/app/uploads/[...path]/route.ts` membaca file dari `UPLOAD_DIR` dan mengirimnya dengan `Cache-Control: public, max-age=31536000, immutable` (nama file unik). Alasan: `next/image` mengambil gambar lewat server Next sendiri, jadi kalau hanya Nginx yang menyajikan `/uploads`, optimizer akan 404. Satu mekanisme ini jalan di dev dan produksi.

**URL di Firestore.** Disimpan relatif: `/uploads/<folder>/<file>`. Tidak terikat domain, jadi aman kalau domain berubah.

**Modul baru `src/lib/storage.ts`** dengan signature yang sama dengan sekarang: `uploadImage(file, folder)` -> `{ success, url }` dan `deleteImage(urlOrPath)`. 9 route cukup ganti baris import. `/dashboard/api/upload` memanggil modul yang sama.

**Validasi upload (call gue, bisa diubah):**
- Hanya `jpeg`, `png`, `webp`, `gif`. Maksimal 5 MB.
- Nama file dibuat server (`timestamp-random.ext`), ekstensi dari tipe terverifikasi, bukan dari nama file user.
- `folder` harus ada di allowlist di atas (menutup path traversal yang sekarang terbuka, karena `folder` dari form dipakai mentah).
- `deleteImage` hanya boleh menghapus file di dalam `UPLOAD_DIR`.

**Akses bukti bayar (call gue):** `payment-proofs/` dan `transaction-proofs/` hanya bisa dibuka kalau sudah login (cek token NextAuth di route handler). Folder lain publik, karena dipakai halaman publik dan dashboard. Sekarang semuanya publik di Supabase.

**Skrip migrasi sekali jalan `scripts/migrate-images.ts`:**
1. Syarat: backup Firestore penuh (semua collection + subcollection) ke JSON.
2. Scan semua dokumen (rekursif, termasuk object/array/string bersarang) untuk URL berawalan prefix Supabase di atas.
3. Download tiap file unik ke `UPLOAD_DIR/<folder>/<file>` (path sama persis, jadi rewrite deterministik).
4. Verifikasi: semua file ada dan ukuran cocok. **Baru setelah itu** tulis ulang URL di Firestore ke `/uploads/...`.
5. Mode `--dry-run` (default) hanya melaporkan jumlah file dan dokumen yang akan berubah. `--apply` untuk eksekusi. Idempotent, bisa dijalankan dua kali (kedua kalinya menangkap upload yang masuk di antara).

**Urutan cutover:** build dan jalankan container baru di VPS (domain belum dinyalakan, tes lewat tunnel atau domain sementara) -> migrasi `--dry-run` -> backup Firestore -> `--apply` -> cek halaman (anggota, blog, divisi, pemilu, keuangan) -> nyalakan `himsi.caddy` -> jalankan migrasi sekali lagi -> Supabase dibiarkan hidup beberapa hari sebagai rollback.

**Pembersihan setelah stabil:** hapus `src/lib/supabase/`, `@supabase/ssr`, `@supabase/supabase-js`, `supabase` (CLI) dari `package.json`, env `NEXT_PUBLIC_SUPABASE_*` dan `SUPABASE_SERVICE_ROLE_KEY`, serta `remotePatterns` Supabase di `next.config.ts`.

## Deploy ke VPS (mengikuti pola Rachel dan Access Monitoring)

Hasil baca VPS (`deploy@177.202.254.146`, read-only): tiap project = clone git di `/opt/<project>` + Docker Compose. Satu Caddy bersama di `/opt/proxy` memegang port 80/443 dan HTTPS otomatis (Let's Encrypt); tiap project hanya menambah `sites/<project>.caddy` dan bergabung ke jaringan Docker `proxy` dengan alias unik. DNS `himsikaliabang.my.id` dan `www.` sudah mengarah ke VPS. Disk bebas 156 GB, RAM 15 GB.

Yang dibuat di repo ini (meniru `/opt/rachel`):
- `next.config.ts`: `output: "standalone"`. `remotePatterns` Supabase **tetap** sampai migrasi URL selesai dan masa rollback lewat, baru dihapus di langkah pembersihan.
- `Dockerfile`: multi-stage Node 22 (deps -> builder -> runner), pakai pnpm lewat corepack karena repo memakai `pnpm-lock.yaml` (Rachel memakai npm), user non-root `nextjs`, `CMD node server.js`. Variabel `NEXT_PUBLIC_*` (Firebase client dan `NEXT_PUBLIC_BASE_URL`) masuk sebagai **build arg**, karena di-inline saat build.
- `.dockerignore`: wajib mengecualikan `.env*`, `exports/` (berisi hash password), `database_schema.*`, `tsc_output.txt`, `node_modules`, `.next`, `.git`, `docs`.
- `deploy/docker-compose.yml`: service `app`, `name: himsi`, `expose: 3000`, `env_file: .env`, `TZ: Asia/Jakarta`, `KEEP_ALIVE_TIMEOUT: "125000"` (mencegah 502 dari Caddy, sesuai catatan Rachel), jaringan `proxy` (external) dengan alias `himsi-app`, named volume `himsi_uploads:/data/uploads`, `restart: unless-stopped`. Ditambah service `migrate` (profile `tools`, image `node:22-bookworm-slim`, user 1001) untuk menjalankan skrip migrasi sekali jalan dengan `env_file` dan volume yang sama seperti app.
- `deploy/app.env.example` (sengaja tidak diawali `.env`, karena `.gitignore` memblokir `.env*`): `NEXT_AUTH_SECRET_TOKEN`, `NEXTAUTH_URL=https://himsikaliabang.my.id`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `UPLOAD_DIR=/data/uploads`. Nilai asli hanya ditulis user ke `/opt/himsi-smart-system/deploy/.env` di VPS; saya tidak membaca atau menyalin `.env.local`.
- `deploy/himsi.caddy` (disalin ke `/opt/proxy/sites/himsi.caddy`): blok `himsikaliabang.my.id` dengan `encode zstd gzip` dan `reverse_proxy himsi-app:3000 { flush_interval -1 }`, plus `www.himsikaliabang.my.id` yang redirect ke apex.
- `deploy/scripts/deploy.sh` (sama dengan Rachel: `git pull --ff-only`, `docker compose up -d --build`, `docker image prune -f`) dan `deploy/scripts/backup.sh` (tar isi volume `himsi_uploads` lewat container `alpine` berjalan sebagai uid user `deploy`, hasil di `/opt/backups/himsi`, retensi 14 hari, `umask 077`, cron 19:00 UTC = 02:00 WIB).

Yang dikerjakan di VPS, **minta konfirmasi user per langkah** karena mengubah server bersama:
1. Clone repo ke `/opt/himsi-smart-system` lewat deploy key read-only dan entri `Host` baru di `~/.ssh/config` (pola `github-access-monitoring`). Repo: `skylann1/hismi-smart-system-2.0`.
2. Folder `/opt/himsi-smart-system` dibuat **user sebagai root** (`install -d -o deploy -g deploy`), karena `/opt` milik root dan `deploy` tanpa sudo (sama seperti langkah 3 runbook Rachel). Lalu `deploy` membuat `/opt/backups/himsi`.
3. Isi `deploy/.env`, lalu `docker compose up -d --build`.
4. Salin `himsi.caddy` ke `/opt/proxy/sites/`, `caddy reload`.
5. Pasang cron backup di crontab `deploy`.

Firestore tetap di Google dan diakses dari VPS lewat internet (kredensial lewat env). Firebase Admin sudah menangani `\n` di `FIREBASE_PRIVATE_KEY` (`.replace(/\\n/g, "\n")`), tapi ini dites saat smoke test karena `env_file` Compose bisa memperlakukan tanda kutip berbeda.

## Risiko
- `next/image` untuk path relatif yang dilayani route handler harus dites nyata (poin utama alasan memilih route handler).
- Disk VPS penuh = upload gagal. Perlu cek sisa disk dan ukuran bucket sebelum jalan.
- Backup gambar hanya di VPS yang sama (seperti backup Rachel). Perlu salinan ke luar VPS kalau datanya penting.
- Dua titik yang membuka celah di kode sekarang dan **belum** masuk lingkup ini: `/api/anggota`, `/api/test`, `/dashboard/api/debug/users` mengembalikan data user (termasuk hash password) tanpa login dan sebaiknya ditutup **sebelum** domain publik dinyalakan. `/dashboard/api/pemilu/vote` mempercayai `userId` dari body. Usul: dikerjakan sebagai langkah terpisah tepat sebelum cutover. Butuh persetujuan user.

## Diserahkan ke builder
Struktur internal skrip, nama file helper, cara membaca stream file di route handler, dan teks pesan error.
