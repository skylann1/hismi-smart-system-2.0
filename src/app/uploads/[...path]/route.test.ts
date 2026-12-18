import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

import { getToken } from "next-auth/jwt";
import { GET } from "./route";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 7)]);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-serve-"));
  process.env.UPLOAD_DIR = dir;
  for (const folder of ["users", "payment-proofs"]) {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, "1.png"), PNG);
  }
  fs.writeFileSync(path.join(dir, "users", "notimage.png"), "<html>");
  vi.mocked(getToken).mockReset();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const call = (...segments: string[]) =>
  GET(new NextRequest(`http://localhost/uploads/${segments.join("/")}`), { params: Promise.resolve({ path: segments }) });

describe("GET /uploads/[...path]", () => {
  it("serves a public image with immutable cache headers", async () => {
    const res = await call("users", "1.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    expect(getToken).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing file", async () => {
    expect((await call("users", "nope.png")).status).toBe(404);
  });

  it("returns 404 for traversal and unknown folders", async () => {
    expect((await call("users", "..", "x")).status).toBe(404);
    expect((await call("secret", "1.png")).status).toBe(404);
  });

  it("returns 404 for a file whose content is not an image", async () => {
    expect((await call("users", "notimage.png")).status).toBe(404);
  });

  it("returns 401 for a private folder without a session", async () => {
    vi.mocked(getToken).mockResolvedValue(null);
    const res = await call("payment-proofs", "1.png");
    expect(res.status).toBe(401);
  });

  it("serves a private folder to a logged-in user with a private cache header", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "u1" } as never);
    const res = await call("payment-proofs", "1.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
  });
});
