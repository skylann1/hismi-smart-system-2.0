import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  detectImageType,
  resolveUploadPath,
  uploadImage,
  deleteImage,
  getUploadDir,
  MAX_IMAGE_BYTES,
  replaceImage,
} from "./storage";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(16)]);

const png = (name = "a.png", type = "image/png") => new File([PNG], name, { type });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-up-"));
  process.env.UPLOAD_DIR = dir;
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("detectImageType", () => {
  it("recognises png, jpeg, gif and webp by magic bytes", () => {
    expect(detectImageType(PNG)).toBe("png");
    expect(detectImageType(JPG)).toBe("jpg");
    expect(detectImageType(GIF)).toBe("gif");
    expect(detectImageType(WEBP)).toBe("webp");
  });

  it("returns null for html text and for an empty buffer", () => {
    expect(detectImageType(Buffer.from("<html>"))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("resolveUploadPath", () => {
  it("returns a path inside the upload dir for a valid folder/file", () => {
    const p = resolveUploadPath(["users", "1.png"]);
    expect(p).toBe(path.join(getUploadDir(), "users", "1.png"));
  });

  it.each([
    [["users", "..", "x"]],
    [["users", "%2e%2e", "x"]],
    [["users", "a\\b.png"]],
    [["users", "a\0.png"]],
    [["secret", "a.png"]],
    [["users"]],
    [["users", ".."]],
  ])("rejects %j", (segments) => {
    expect(resolveUploadPath(segments as string[])).toBeNull();
  });
});

describe("uploadImage", () => {
  it("stores a valid png and returns a relative /uploads url", async () => {
    const res = await uploadImage(png(), "users");
    expect(res.success).toBe(true);
    expect(res.url).toMatch(/^\/uploads\/users\/\d+-[a-f0-9]{32}\.png$/);
    const onDisk = path.join(dir, "users", path.basename(res.url!));
    expect(fs.existsSync(onDisk)).toBe(true);
  });

  it("rejects a folder outside the allowlist", async () => {
    for (const folder of ["../etc", "random"]) {
      const res = await uploadImage(png(), folder);
      expect(res.success).toBe(false);
      expect(res.error).toContain("Folder");
    }
  });

  it("rejects a file larger than 5 MB", async () => {
    const big = new File([Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)])], "big.png", { type: "image/png" });
    const res = await uploadImage(big, "users");
    expect(res.success).toBe(false);
    expect(res.error).toContain("5 MB");
  });

  it("rejects text that pretends to be a png", async () => {
    const fake = new File(["<script>alert(1)</script>"], "a.png", { type: "image/png" });
    const res = await uploadImage(fake, "users");
    expect(res.success).toBe(false);
    expect(res.error).toContain("Tipe file");
    expect(fs.existsSync(path.join(dir, "users"))).toBe(false);
  });
});

describe("deleteImage", () => {
  it("deletes a stored file by its /uploads url", async () => {
    const { url } = await uploadImage(png(), "blog");
    const res = await deleteImage(url!, "images");
    expect(res.success).toBe(true);
    expect(fs.readdirSync(path.join(dir, "blog"))).toHaveLength(0);
  });

  it("refuses path traversal and leaves files outside the dir untouched", async () => {
    const outside = path.join(path.dirname(dir), "outside-secret.txt");
    fs.writeFileSync(outside, "keep");
    try {
      const res = await deleteImage(`/uploads/../${path.basename(outside)}`);
      expect(res.success).toBe(false);
      expect(fs.readFileSync(outside, "utf8")).toBe("keep");
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  it("returns success:false (no throw) for a legacy supabase url", async () => {
    const res = await deleteImage("https://x.supabase.co/storage/v1/object/public/images/users/1.png");
    expect(res.success).toBe(false);
  });
});

describe("replaceImage", () => {
  it("uploads the new file and only then deletes the old one", async () => {
    const { url: oldUrl } = await uploadImage(png(), "users");
    const res = await replaceImage(oldUrl, png("baru.png"), "users");
    expect(res.success).toBe(true);
    expect(res.url).not.toBe(oldUrl);
    const files = fs.readdirSync(path.join(dir, "users"));
    expect(files).toEqual([path.basename(res.url!)]);
  });

  it("keeps the old file when the new upload is rejected", async () => {
    const { url: oldUrl } = await uploadImage(png(), "users");
    const fake = new File(["<script>"], "a.png", { type: "image/png" });
    const res = await replaceImage(oldUrl, fake, "users");
    expect(res.success).toBe(false);
    expect(fs.existsSync(path.join(dir, "users", path.basename(oldUrl!)))).toBe(true);
  });

  it("works when there is no old image or it is a legacy url", async () => {
    expect((await replaceImage(null, png(), "blog")).success).toBe(true);
    expect((await replaceImage("https://x.supabase.co/storage/v1/object/public/images/blog/1.png", png(), "blog")).success).toBe(true);
  });
});
