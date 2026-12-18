import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST } from "./route";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-api-up-"));
  process.env.UPLOAD_DIR = dir;
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const post = (fields: Record<string, string | File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return POST(new NextRequest("http://localhost/dashboard/api/upload", { method: "POST", body: fd }));
};

describe("POST /dashboard/api/upload", () => {
  it("stores a png under payment-proofs and returns its relative url", async () => {
    const res = await post({ file: new File([PNG], "bukti.png", { type: "image/png" }), folder: "payment-proofs" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.url).toMatch(/^\/uploads\/payment-proofs\/\d+-[a-f0-9]{32}\.png$/);
  });

  it("rejects a folder outside the allowlist with 400", async () => {
    const res = await post({ file: new File([PNG], "a.png", { type: "image/png" }), folder: "../x" });
    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
  });

  it("returns 400 when no file is sent", async () => {
    const res = await post({ folder: "uploads" });
    expect(res.status).toBe(400);
  });

  it("defaults to the uploads folder when none is given", async () => {
    const res = await post({ file: new File([PNG], "a.png", { type: "image/png" }) });
    expect((await res.json()).url).toMatch(/^\/uploads\/uploads\//);
  });
});
