import fs from "node:fs";
import path from "node:path";
import { UPLOAD_FOLDERS, detectImageType } from "../src/lib/storage";

export const SUPABASE_PREFIX = "https://pntnyljcwkjztwucjznw.supabase.co/storage/v1/object/public/images/";
const LOCAL_PREFIX = "/uploads/";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const URL_RE = new RegExp(`${escapeRegExp(SUPABASE_PREFIX)}([^\\s"'<>()\\\\]+)`, "g");
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

/** Tanda baca kalimat di ujung URL yang tertangkap regex (bukan bagian nama file), mis. "." atau ",". */
const trailingPunct = (m: string) => m.match(/[.,;:!?]+$/)?.[0] ?? "";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Mengganti setiap URL Supabase Storage menjadi `/uploads/...` di string, array, dan plain object (rekursif).
 * Objek non-plain (Timestamp, Date, DocumentReference, ...) dikembalikan apa adanya.
 * Nilai yang tidak berubah dikembalikan sebagai referensi yang sama.
 */
export function rewriteValue(
  value: unknown,
  mode: "local" | { placeholder: string } = "local"
): { value: unknown; files: string[] } {
  const files: string[] = [];
  const seen = new Set<string>();

  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (!v.includes(SUPABASE_PREFIX)) return v;
      for (const m of v.matchAll(URL_RE)) {
        // Tanda baca kalimat setelah URL ("…/1.png.") bukan bagian nama file.
        const file = m[1].split(/[?#]/)[0].replace(/[.,;:!?]+$/, "");
        if (!seen.has(file)) {
          seen.add(file);
          files.push(file);
        }
      }
      // placeholder: sumber gambar sudah hilang, ganti URL utuh (termasuk nama file) dengan gambar pengganti.
      if (mode !== "local") return v.replace(URL_RE, (m) => mode.placeholder + m.slice(m.length - trailingPunct(m).length));
      return v.split(SUPABASE_PREFIX).join(LOCAL_PREFIX);
    }
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((item) => {
        const next = walk(item);
        if (next !== item) changed = true;
        return next;
      });
      return changed ? out : v;
    }
    if (isPlainObject(v)) {
      let changed = false;
      const out: Record<string, unknown> = {};
      for (const [k, item] of Object.entries(v)) {
        const next = walk(item);
        if (next !== item) changed = true;
        out[k] = next;
      }
      return changed ? out : v;
    }
    return v;
  };

  return { value: walk(value), files };
}

type Failure = { file: string; reason: string };
type DownloadResult = { ok: string[]; failed: Failure[] };

/** Pesan error + kode penyebab jaringan (mis. "fetch failed (ENOTFOUND)"). */
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const code = (err as { cause?: { code?: string } }).cause?.code;
  return code ? `${err.message} (${code})` : err.message;
}

/** Satu baris penjelasan kalau semua kegagalan punya penyebab yang sama; selain itu null. */
export function summarizeFailures(failed: Failure[]): string | null {
  if (failed.length === 0) return null;
  const reason = failed[0].reason;
  if (!failed.every((f) => f.reason === reason)) return null;
  return `Semua ${failed.length} file gagal dengan penyebab sama: ${reason} — sumber gambar (Supabase) kemungkinan tidak bisa dijangkau.`;
}

/** Mengunduh tiap `<folder>/<file>` dari Supabase ke `outDir/<folder>/<file>`. Tidak pernah menulis di luar `outDir`. */
export async function downloadAll(files: string[], outDir: string, fetchFn: typeof fetch): Promise<DownloadResult> {
  const result: DownloadResult = { ok: [], failed: [] };

  for (const file of files) {
    const reason = await downloadOne(file);
    if (reason) result.failed.push({ file, reason });
    else result.ok.push(file);
  }
  return result;

  async function downloadOne(file: string): Promise<string | null> {
    const parts = file.split("/");
    if (parts.length !== 2 || !UPLOAD_FOLDERS.includes(parts[0]) || !SAFE_NAME.test(parts[1]) || parts[1].startsWith(".")) {
      return "path tidak didukung";
    }

    const target = path.join(outDir, parts[0], parts[1]);
    const tmp = `${target}.tmp`;
    const src = SUPABASE_PREFIX + file;

    try {
      if (fs.existsSync(target)) {
        let head: Response;
        try {
          head = await fetchFn(src, { method: "HEAD" });
        } catch (err: unknown) {
          // Sumber tidak terjangkau: salinan lokal yang sudah ada dipakai kalau memang gambar valid.
          if (detectImageType(await fs.promises.readFile(target))) return null;
          return describeError(err);
        }
        const length = head.headers.get("content-length");
        if (head.ok && length !== null && !head.headers.get("content-encoding") && Number(length) === fs.statSync(target).size) {
          return null;
        }
      }

      const res = await fetchFn(src);
      if (!res.ok) return `HTTP ${res.status}`;

      const buf = Buffer.from(await res.arrayBuffer());
      const length = res.headers.get("content-length");
      if (length !== null && !res.headers.get("content-encoding") && Number(length) !== buf.length) {
        return "ukuran tidak cocok";
      }
      if (!detectImageType(buf)) return "bukan gambar (JPG/PNG/WEBP/GIF)";

      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, target);
      return null;
    } catch (err: unknown) {
      await fs.promises.rm(tmp, { force: true });
      return describeError(err);
    }
  }
}

export type FieldChange = { ref: { path: string }; field: string; value: unknown; updateTime: unknown };
type BatchLike = { update: (...args: never[]) => unknown; commit: () => Promise<unknown> };

/**
 * Menulis perubahan per dokumen: semua field satu dokumen dalam SATU update, dengan prasyarat
 * lastUpdateTime = waktu saat dipindai. Kalau dokumen diedit orang setelah dipindai, commit batch
 * gagal (FAILED_PRECONDITION) alih-alih menimpa editan itu. Migrasi aman diulang.
 * Mengembalikan jumlah dokumen yang ditulis.
 */
export async function writeChanges(
  changes: FieldChange[],
  newBatch: () => BatchLike,
  toFieldPath: (field: string) => unknown,
  docsPerBatch = 400
): Promise<number> {
  const byDoc = new Map<string, { ref: FieldChange["ref"]; updateTime: unknown; pairs: unknown[] }>();
  for (const c of changes) {
    const entry = byDoc.get(c.ref.path) ?? { ref: c.ref, updateTime: c.updateTime, pairs: [] };
    entry.pairs.push(toFieldPath(c.field), c.value);
    byDoc.set(c.ref.path, entry);
  }

  const docs = [...byDoc.values()];
  for (let i = 0; i < docs.length; i += docsPerBatch) {
    const batch = newBatch();
    for (const d of docs.slice(i, i + docsPerBatch)) {
      (batch.update as (...args: unknown[]) => unknown)(d.ref, ...d.pairs, { lastUpdateTime: d.updateTime });
    }
    await batch.commit();
  }
  return docs.length;
}
