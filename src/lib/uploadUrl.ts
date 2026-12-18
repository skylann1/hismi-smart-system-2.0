// Aman dipakai di server maupun komponen klien (tanpa import Node).
const SAFE_FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** true hanya untuk URL file hasil upload aplikasi ini: `/uploads/<folder>/<nama-file-aman>`. */
export function isLocalUploadUrl(url: unknown, folder: string): url is string {
  if (typeof url !== "string") return false;
  const prefix = `/uploads/${folder}/`;
  if (!url.startsWith(prefix)) return false;
  return SAFE_FILE_NAME.test(url.slice(prefix.length));
}
