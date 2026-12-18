/**
 * Migrasi sekali jalan: gambar Supabase Storage -> UPLOAD_DIR, lalu tulis ulang URL di Firestore.
 *
 *   Dry-run (default, read-only):  pnpm tsx --env-file=<env> scripts/migrate-images.ts
 *   Backup JSON ke stdout:         pnpm tsx --env-file=<env> scripts/migrate-images.ts --dump > backup.json
 *   Eksekusi:                      UPLOAD_DIR=... pnpm tsx --env-file=<env> scripts/migrate-images.ts --apply --backup-file backup.json
 *
 * --apply menulis ulang Firestore HANYA jika semua file berhasil diunduh dan diverifikasi.
 */
import fs from "node:fs";
import admin from "firebase-admin";
import { downloadAll, rewriteValue, summarizeFailures, writeChanges, type FieldChange } from "./migrate-lib";

type Change = FieldChange;

const log = (...args: unknown[]) => console.error(...args);

function initFirestore() {
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
      }),
    });
  }
  return admin.firestore();
}

const CONCURRENCY = 25;

/** Semua dokumen di collection ini + subcollection-nya (rekursif). listCollections dijalankan paralel per 25 dokumen. */
async function collectDocs(collection: admin.firestore.CollectionReference): Promise<admin.firestore.QueryDocumentSnapshot[]> {
  const snap = await collection.get();
  const out = [...snap.docs];
  for (let i = 0; i < snap.docs.length; i += CONCURRENCY) {
    const chunk = snap.docs.slice(i, i + CONCURRENCY);
    const subs = (await Promise.all(chunk.map((d) => d.ref.listCollections()))).flat();
    const nested = await Promise.all(subs.map(collectDocs));
    out.push(...nested.flat());
  }
  return out;
}

async function* allDocs(db: admin.firestore.Firestore) {
  log("Menghubungkan ke Firestore ...");
  const cols = await db.listCollections();
  log(`Collection top-level: ${cols.map((c) => c.id).join(", ")}`);
  for (const col of cols) {
    const docs = await collectDocs(col);
    log(`  dipindai ${col.id}: ${docs.length} dokumen (termasuk subcollection)`);
    yield* docs;
  }
}

function jsonReplacer(_key: string, value: unknown) {
  if (value instanceof admin.firestore.Timestamp) return { __timestamp: value.toDate().toISOString() };
  if (value instanceof admin.firestore.DocumentReference) return { __ref: value.path };
  if (value instanceof admin.firestore.GeoPoint) return { __geo: [value.latitude, value.longitude] };
  return value;
}

async function dump(db: admin.firestore.Firestore) {
  const out: Record<string, unknown> = {};
  let n = 0;
  for await (const doc of allDocs(db)) {
    out[doc.ref.path] = doc.data();
    n++;
  }
  process.stdout.write(JSON.stringify(out, jsonReplacer, 2));
  log(`Dump selesai: ${n} dokumen.`);
}

const PLACEHOLDER = "/placeholder.svg";

async function scan(db: admin.firestore.Firestore, mode: "local" | { placeholder: string }) {
  const changes: Change[] = [];
  const files = new Set<string>();
  const perCollection = new Map<string, Set<string>>();
  let scanned = 0;

  for await (const doc of allDocs(db)) {
    scanned++;
    for (const [field, val] of Object.entries(doc.data())) {
      const r = rewriteValue(val, mode);
      if (r.files.length === 0 && r.value === val) continue;
      changes.push({ ref: doc.ref, field, value: r.value, updateTime: doc.updateTime });
      r.files.forEach((f) => files.add(f));
      const key = doc.ref.parent.id;
      if (!perCollection.has(key)) perCollection.set(key, new Set());
      perCollection.get(key)!.add(doc.ref.path);
    }
  }
  return { changes, files: [...files], perCollection, scanned };
}

async function main() {
  const args = process.argv.slice(2);
  const db = initFirestore();

  if (args.includes("--dump")) return dump(db);

  const apply = args.includes("--apply");
  // Sumber gambar (Supabase) sudah tidak ada: ganti semua URL mati dengan placeholder, tanpa mengunduh apa pun.
  const clearDead = args.includes("--clear-dead");
  const backupIdx = args.indexOf("--backup-file");
  const backupFile = backupIdx >= 0 ? args[backupIdx + 1] : undefined;

  if (apply) {
    if (!backupFile || !fs.existsSync(backupFile) || fs.statSync(backupFile).size === 0) {
      log("--apply butuh --backup-file <path> yang sudah ada dan tidak kosong (buat dulu dengan --dump).");
      process.exit(1);
    }
    if (!clearDead && !process.env.UPLOAD_DIR) {
      log("--apply butuh env UPLOAD_DIR yang diset eksplisit.");
      process.exit(1);
    }
  }

  const { changes, files, perCollection, scanned } = await scan(db, clearDead ? { placeholder: PLACEHOLDER } : "local");
  log(`Dokumen dipindai: ${scanned}`);
  for (const [col, docs] of perCollection) log(`  ${col}: ${docs.size} dokumen berubah`);
  log(`Field berubah: ${changes.length}, file unik: ${files.length}`);

  if (!apply) {
    log("Dry-run: tidak ada yang diunduh atau diubah. Tambahkan --apply untuk eksekusi.");
    return;
  }

  if (clearDead) {
    log(`Mode --clear-dead: ${files.length} URL Supabase diganti dengan ${PLACEHOLDER} (tanpa unduhan). Menulis ulang Firestore ...`);
  } else {
    log(`Mengunduh ${files.length} file ke ${process.env.UPLOAD_DIR} ...`);
    const dl = await downloadAll(files, process.env.UPLOAD_DIR!, fetch);
    if (dl.failed.length > 0) {
      log(`GAGAL ${dl.failed.length} file. Firestore TIDAK diubah:`);
      const summary = summarizeFailures(dl.failed);
      if (summary) log(summary);
      else for (const f of dl.failed) log(`  ${f.file}: ${f.reason}`);
      process.exit(1);
    }
    log(`Semua ${dl.ok.length} file ada di disk. Menulis ulang Firestore ...`);
  }

  try {
    // FieldPath supaya nama field yang mengandung titik tidak dibaca sebagai path bersarang.
    const docs = await writeChanges(changes, () => db.batch(), (f) => new admin.firestore.FieldPath(f));
    log(`Selesai: ${changes.length} field di ${docs} dokumen ditulis ulang.`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/FAILED_PRECONDITION|precondition/i.test(msg)) {
      log("Sebagian dokumen diubah orang setelah dipindai, batch itu dibatalkan (tidak ada yang tertimpa).");
      log("Jalankan --apply sekali lagi: aman, file yang sudah ada dilewati.");
      process.exit(2);
    }
    throw err;
  }
}

main().catch((err) => {
  log(err instanceof Error ? err.message : err);
  process.exit(1);
});
