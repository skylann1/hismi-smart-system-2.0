import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

vi.mock("@/lib/firebase/services", () => ({
  getDataByNama: vi.fn(),
  updateDivisiDesc: vi.fn(async () => ({ success: true })),
}));

import { getDataByNama, updateDivisiDesc } from "@/lib/firebase/services";
import { PATCH } from "./route";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-bph-"));
  process.env.UPLOAD_DIR = dir;
  fs.mkdirSync(path.join(dir, "divisi"), { recursive: true });
  fs.writeFileSync(path.join(dir, "divisi", "old1.png"), PNG);
  fs.writeFileSync(path.join(dir, "divisi", "old2.png"), PNG);
  vi.mocked(getDataByNama).mockResolvedValue({
    success: true,
    data: { images: { image1: "/uploads/divisi/old1.png", image2: "/uploads/divisi/old2.png" } },
  } as never);
  vi.mocked(updateDivisiDesc).mockClear();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const patch = (fields: Record<string, File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return PATCH(new NextRequest("http://localhost/dashboard/api/publikasi/bph/edit", { method: "PATCH", body: fd }));
};

describe("PATCH /dashboard/api/publikasi/bph/edit", () => {
  it("keeps the old image and its file when a new upload is rejected, and reports failure", async () => {
    const res = await patch({ image1: new File(["<script>"], "x.png", { type: "image/png" }) });
    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
    expect(fs.existsSync(path.join(dir, "divisi", "old1.png"))).toBe(true);
    const saved = vi.mocked(updateDivisiDesc).mock.calls[0]?.[2] as { images: Record<string, string | null> } | undefined;
    if (saved) expect(saved.images.image1).toBe("/uploads/divisi/old1.png");
  });

  it("replaces an image on a valid upload and removes the old file", async () => {
    const res = await patch({ image2: new File([PNG], "baru.png", { type: "image/png" }) });
    expect(res.status).toBe(200);
    const saved = vi.mocked(updateDivisiDesc).mock.calls[0][2] as { images: Record<string, string | null> };
    expect(saved.images.image2).toMatch(/^\/uploads\/divisi\//);
    expect(saved.images.image2).not.toBe("/uploads/divisi/old2.png");
    expect(saved.images.image1).toBe("/uploads/divisi/old1.png");
    expect(fs.existsSync(path.join(dir, "divisi", "old2.png"))).toBe(false);
  });
});
