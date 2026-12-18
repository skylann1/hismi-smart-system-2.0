# Deploy HIMSI Smart System ke VPS

Pola sama dengan `/opt/rachel` dan `/opt/access-monitoring`: clone repo di `/opt/<project>`,
jalan sebagai Docker Compose, HTTPS dipegang **Caddy bersama** di `/opt/proxy`.

- Domain: `himsikaliabang.my.id` (+ `www.` redirect ke apex)
- Database: **Firestore** (tetap di Google, diakses lewat internet)
- Gambar: volume Docker `himsi_uploads` -> `/data/uploads` di container, disajikan route `/uploads/...`
- Backup gambar: `/opt/backups/himsi/uploads-*.tar.gz` (cron harian 02:00 WIB)

## Pemasangan pertama

```bash
# 1. (root) folder project
install -d -o deploy -g deploy /opt/himsi-smart-system

# 2. (deploy) deploy key read-only untuk repo ini
ssh-keygen -t ed25519 -N "" -f ~/.ssh/github_himsi
cat >> ~/.ssh/config <<'EOF'
Host github-himsi
  HostName github.com
  User git
  IdentityFile ~/.ssh/github_himsi
  IdentitiesOnly yes
EOF
cat ~/.ssh/github_himsi.pub   # tempel di GitHub -> repo -> Settings -> Deploy keys (read-only)
git clone git@github-himsi:skylann1/hismi-smart-system-2.0.git /opt/himsi-smart-system
mkdir -p /opt/backups/himsi && chmod 711 /opt/backups/himsi   # 711: container migrate (uid 1001) perlu bisa stat file backup

# 3. (deploy) env
cd /opt/himsi-smart-system/deploy
cp app.env.example .env && chmod 600 .env && nano .env

# 4. (deploy) build & jalan
docker compose up -d --build
docker compose exec app node -e "fetch('http://localhost:3000/').then(r=>console.log(r.status))"

# 5. (deploy) migrasi gambar dari Supabase (lihat bagian Migrasi)

# 6. (deploy) sambungkan domain di Caddy bersama
cp /opt/himsi-smart-system/deploy/himsi.caddy /opt/proxy/sites/himsi.caddy
cd /opt/proxy
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile \
  && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile

# 7. (deploy) cron backup: tambahkan SATU baris ini lewat `crontab -e`
# 0 19 * * * umask 077; bash /opt/himsi-smart-system/deploy/scripts/backup.sh >> /opt/backups/himsi/backup.log 2>&1
```

## Migrasi gambar (sekali jalan)

```bash
cd /opt/himsi-smart-system/deploy
docker compose --profile tools run --rm migrate                      # dry-run, read-only
umask 077
F=firestore-$(date -u +%Y%m%d-%H%M%S).json
docker compose --profile tools run --rm -T migrate --dump > /opt/backups/himsi/$F   # backup Firestore
python3 -c "import json,sys; json.load(open(sys.argv[1]))" /opt/backups/himsi/$F && echo "backup JSON valid"   # WAJIB lolos sebelum --apply
docker compose --profile tools run --rm migrate --apply --backup-file /backup/$F
```

`--apply` hanya menulis ulang Firestore kalau **semua** file sudah terunduh dan terverifikasi.
Aman dijalankan ulang (file yang sudah ada dilewati).

## Operasional harian

| Perlu | Perintah |
|---|---|
| Update ke `main` terbaru | `bash /opt/himsi-smart-system/deploy/scripts/deploy.sh` |
| Log app | `cd /opt/himsi-smart-system/deploy && docker compose logs -f --tail 100 app` |
| Restart | `docker compose restart app` |
| Backup manual | `bash /opt/himsi-smart-system/deploy/scripts/backup.sh` |
| Restore gambar | `docker run --rm -v himsi_uploads:/data -v /opt/backups/himsi:/in alpine sh -c 'tar xzf /in/uploads-<STAMP>.tar.gz -C /data && chown -R 1001:1001 /data'` |

Backup hanya ada di VPS yang sama. Salin `/opt/backups/himsi` ke luar VPS secara berkala
(mis. `rsync` dari laptop) kalau datanya penting.
