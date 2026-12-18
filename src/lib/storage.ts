import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const UPLOAD_FOLDERS: readonly string[] = [
  "users",
  "blog",
  "divisi",
  "paslon-ketua",
  "paslon-wakil",
  "payment-proofs",
  "transaction-proofs",
  "uploads",
];

/** Folder yang hanya boleh dibuka oleh user yang sudah login. */
export const PRIVATE_FOLDERS: readonly string[] = ["payment-proofs", "transaction-proofs"];

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const URL_PREFIX = "/uploads/";
const SAFE_FILE_NAME = /^[A-Za-z0-9._-]+$/;

export type ImageType = "jpg" | "png" | "webp" | "gif";

type StorageResult = { success: boolean; url?: string; error?: string };
type DeleteResult = { success: boolean; message?: string; error?: string };

export function getUploadDir(): string {
  return process.env.UPLOAD_DIR || path.join(process.cwd(), ".local-uploads");
}

/** Menentukan tipe gambar dari isi file (magic bytes), bukan dari nama atau MIME yang dikirim user. */
export function detectImageType(buf: Buffer): ImageType | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 6) {
    const head = buf.subarray(0, 6).toString("latin1");
    if (head === "GIF87a" || head === "GIF89a") return "gif";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return "webp";
  }
  return null;
}

/**
 * Mengubah segmen setelah `/uploads/` (mis. ["users", "1.png"]) menjadi path absolut di dalam UPLOAD_DIR.
 * Mengembalikan null untuk apa pun yang bukan tepat `<folder-allowlist>/<nama-file-aman>`.
 */
export function resolveUploadPath(segments: string[]): string | null {
  if (segments.length !== 2) return null;
  const [folder, file] = segments;
  if (!UPLOAD_FOLDERS.includes(folder)) return null;
  if (!SAFE_FILE_NAME.test(file) || file.startsWith(".")) return null;

  const base = path.resolve(getUploadDir());
  const resolved = path.join(base, folder, file);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

export async function uploadImage(file: File, folder: string = "users"): Promise<StorageResult> {
  try {
    if (!UPLOAD_FOLDERS.includes(folder)) {
      return { success: false, error: "Folder tujuan tidak valid." };
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return { success: false, error: "Ukuran file maksimal 5 MB." };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const type = detectImageType(buffer);
    if (!type) {
      return { success: false, error: "Tipe file tidak didukung (hanya JPG, PNG, WEBP, GIF)." };
    }

    // 16 byte acak: URL bukti bayar tidak bisa ditebak walau hanya dilindungi login.
    const fileName = `${Date.now()}-${randomBytes(16).toString("hex")}.${type}`;
    const target = resolveUploadPath([folder, fileName]);
    if (!target) return { success: false, error: "Path tujuan tidak valid." };

    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, buffer);

    return { success: true, url: `${URL_PREFIX}${folder}/${fileName}` };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Parameter kedua diabaikan; dipertahankan supaya pemanggil lama (`deleteImage(url, "images")`) tetap valid. */
export async function deleteImage(urlOrPath: string, _bucket?: string): Promise<DeleteResult> {
  void _bucket;
  if (!urlOrPath.startsWith(URL_PREFIX)) {
    return { success: false, error: "Bukan file di penyimpanan lokal." };
  }
  const target = resolveUploadPath(urlOrPath.slice(URL_PREFIX.length).split("/"));
  if (!target) return { success: false, error: "Path file tidak valid." };

  try {
    await fs.promises.unlink(target);
    return { success: true, message: "Image deleted successfully" };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Ganti gambar: unggah yang baru DULU, hapus yang lama hanya jika unggahan berhasil.
 * Kalau unggahan ditolak (tipe/ukuran/disk), gambar lama tetap utuh dan hasilnya success:false.
 */
export async function replaceImage(
  oldUrl: string | null | undefined,
  file: File,
  folder: string
): Promise<StorageResult> {
  const uploaded = await uploadImage(file, folder);
  if (uploaded.success && oldUrl) await deleteImage(oldUrl);
  return uploaded;
}
