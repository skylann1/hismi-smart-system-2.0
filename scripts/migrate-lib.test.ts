import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SUPABASE_PREFIX, rewriteValue, downloadAll, summarizeFailures, writeChanges } from "./migrate-lib";

const url = (file: string) => `${SUPABASE_PREFIX}${file}`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);

describe("rewriteValue", () => {
  it("rewrites a plain url string", () => {
    const r = rewriteValue(url("users/1.png"));
    expect(r.value).toBe("/uploads/users/1.png");
    expect(r.files).toEqual(["users/1.png"]);
  });

  it("rewrites a url embedded in the middle of long text", () => {
    const text = `Lihat gambar ini: ${url("blog/2.png")} lalu baca selanjutnya.`;
    const r = rewriteValue(text);
    expect(r.value).toBe("Lihat gambar ini: /uploads/blog/2.png lalu baca selanjutnya.");
    expect(r.files).toEqual(["blog/2.png"]);
  });

  it("rewrites inside nested arrays and objects", () => {
    const r = rewriteValue({
      gambar_tambahan: { gambar1: url("blog/a.png"), gambar2: url("blog/b.png") },
      paragraf: [{ konten: "teks" }, [url("blog/c.png")]],
    });
    expect(r.value).toEqual({
      gambar_tambahan: { gambar1: "/uploads/blog/a.png", gambar2: "/uploads/blog/b.png" },
      paragraf: [{ konten: "teks" }, ["/uploads/blog/c.png"]],
    });
    expect(r.files).toEqual(["blog/a.png", "blog/b.png", "blog/c.png"]);
  });

  it("keeps Date and other class instances as the same reference", () => {
    class FakeTimestamp {
      constructor(public seconds: number) {}
    }
    const date = new Date();
    const ts = new FakeTimestamp(1);
    const r = rewriteValue({ foto: url("users/1.png"), createdAt: date, updatedAt: ts });
    const out = r.value as { createdAt: Date; updatedAt: FakeTimestamp };
    expect(out.createdAt).toBe(date);
    expect(out.updatedAt).toBe(ts);
  });

  it("returns the same value and no files when there is no url", () => {
    const input = { nama: "Budi", tags: ["a"], n: 3 };
    const r = rewriteValue(input);
    expect(r.value).toBe(input);
    expect(r.files).toEqual([]);
  });

  it("lists a file once even if it appears twice", () => {
    const r = rewriteValue([url("users/1.png"), url("users/1.png")]);
    expect(r.files).toEqual(["users/1.png"]);
  });
});

describe("downloadAll", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-mig-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const okResponse = (body: Buffer) =>
    new Response(new Uint8Array(body), { status: 200, headers: { "content-length": String(body.length) } });

  it("downloads every file when all respond 200", async () => {
    const fetchFn = vi.fn(async () => okResponse(PNG));
    const r = await downloadAll(["users/1.png", "blog/2.png"], dir, fetchFn as unknown as typeof fetch);
    expect(r.ok).toEqual(["users/1.png", "blog/2.png"]);
    expect(r.failed).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "users", "1.png")).equals(PNG)).toBe(true);
  });

  it("reports a 404 as failed and leaves no partial file behind", async () => {
    const fetchFn = vi.fn(async (u: string) =>
      u.endsWith("missing.png") ? new Response("nope", { status: 404 }) : okResponse(PNG)
    );
    const r = await downloadAll(["users/1.png", "users/missing.png"], dir, fetchFn as unknown as typeof fetch);
    expect(r.ok).toEqual(["users/1.png"]);
    expect(r.failed).toEqual([{ file: "users/missing.png", reason: "HTTP 404" }]);
    expect(fs.readdirSync(path.join(dir, "users"))).toEqual(["1.png"]);
  });

  it("does not download again a file that already exists with the same size", async () => {
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === "HEAD"
        ? new Response(null, { status: 200, headers: { "content-length": String(PNG.length) } })
        : okResponse(PNG)
    );
    await downloadAll(["users/1.png"], dir, fetchFn as unknown as typeof fetch);
    fetchFn.mockClear();
    const r = await downloadAll(["users/1.png"], dir, fetchFn as unknown as typeof fetch);
    expect(r.ok).toEqual(["users/1.png"]);
    const gets = fetchFn.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method !== "HEAD");
    expect(gets).toHaveLength(0);
  });

  it("refuses paths that escape the output dir or are not servable", async () => {
    const fetchFn = vi.fn(async () => okResponse(PNG));
    const r = await downloadAll(["../evil.png", "users/../../x.png", "unknownfolder/1.png", "users/a b.png"], dir, fetchFn as unknown as typeof fetch);
    expect(r.ok).toEqual([]);
    expect(r.failed.map((f) => f.file)).toEqual(["../evil.png", "users/../../x.png", "unknownfolder/1.png", "users/a b.png"]);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(path.dirname(dir), "evil.png"))).toBe(false);
  });

  it("reports content that is not an image as failed", async () => {
    const html = Buffer.from("<html>not an image</html>");
    const fetchFn = vi.fn(async () => okResponse(html));
    const r = await downloadAll(["users/1.png"], dir, fetchFn as unknown as typeof fetch);
    expect(r.failed).toEqual([{ file: "users/1.png", reason: "bukan gambar (JPG/PNG/WEBP/GIF)" }]);
    expect(fs.existsSync(path.join(dir, "users", "1.png"))).toBe(false);
  });
});

describe("rewriteValue punctuation", () => {
  it("does not swallow a trailing period or comma after a url in text", () => {
    const r = rewriteValue(`Lihat ${url("blog/1.png")}. Lalu ${url("blog/2.png")}, selesai`);
    expect(r.files).toEqual(["blog/1.png", "blog/2.png"]);
    expect(r.value).toBe("Lihat /uploads/blog/1.png. Lalu /uploads/blog/2.png, selesai");
  });
});

describe("downloadAll when the source is unreachable", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "himsi-mig-down-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const unreachable = vi.fn(async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  });

  it("puts the network cause code in the failure reason", async () => {
    const r = await downloadAll(["users/1.png"], dir, unreachable as unknown as typeof fetch);
    expect(r.failed).toEqual([{ file: "users/1.png", reason: "fetch failed (ENOTFOUND)" }]);
  });

  it("keeps a pre-seeded local file that is a valid image", async () => {
    fs.mkdirSync(path.join(dir, "users"), { recursive: true });
    fs.writeFileSync(path.join(dir, "users", "1.png"), PNG);
    const r = await downloadAll(["users/1.png"], dir, unreachable as unknown as typeof fetch);
    expect(r.ok).toEqual(["users/1.png"]);
    expect(r.failed).toEqual([]);
  });

  it("still fails a pre-seeded local file that is not an image", async () => {
    fs.mkdirSync(path.join(dir, "users"), { recursive: true });
    fs.writeFileSync(path.join(dir, "users", "1.png"), "<html>");
    const r = await downloadAll(["users/1.png"], dir, unreachable as unknown as typeof fetch);
    expect(r.failed.map((f) => f.file)).toEqual(["users/1.png"]);
  });
});

describe("summarizeFailures", () => {
  it("explains in one line when every failure has the same cause", () => {
    const line = summarizeFailures([
      { file: "users/1.png", reason: "fetch failed (ENOTFOUND)" },
      { file: "users/2.png", reason: "fetch failed (ENOTFOUND)" },
    ]);
    expect(line).toContain("2");
    expect(line).toContain("ENOTFOUND");
    expect(line).toContain("tidak bisa dijangkau");
  });

  it("returns null when causes differ", () => {
    expect(summarizeFailures([
      { file: "a/1.png", reason: "HTTP 404" },
      { file: "a/2.png", reason: "fetch failed (ENOTFOUND)" },
    ])).toBeNull();
  });
});

describe("writeChanges", () => {
  const makeDb = () => {
    const batches: { updates: unknown[][]; committed: boolean }[] = [];
    const newBatch = () => {
      const b = { updates: [] as unknown[][], committed: false };
      batches.push(b);
      return {
        update: (...args: unknown[]) => { b.updates.push(args); },
        commit: async () => { b.committed = true; },
      };
    };
    return { batches, newBatch };
  };
  const fp = (f: string) => `FP(${f})`;

  it("writes all fields of one document in a single update guarded by lastUpdateTime", async () => {
    const { batches, newBatch } = makeDb();
    const ref = { path: "users/u1" };
    const t = { t: 1 };
    const n = await writeChanges(
      [
        { ref, field: "imageUrl", value: "/uploads/users/1.png", updateTime: t },
        { ref, field: "foto", value: "/uploads/users/2.png", updateTime: t },
      ],
      newBatch,
      fp
    );
    expect(n).toBe(1);
    expect(batches).toHaveLength(1);
    expect(batches[0].updates).toEqual([
      [ref, "FP(imageUrl)", "/uploads/users/1.png", "FP(foto)", "/uploads/users/2.png", { lastUpdateTime: t }],
    ]);
    expect(batches[0].committed).toBe(true);
  });

  it("starts a new batch every 400 documents", async () => {
    const { batches, newBatch } = makeDb();
    const changes = Array.from({ length: 401 }, (_, i) => ({
      ref: { path: `absen/${i}` }, field: "foto", value: "/uploads/users/1.png", updateTime: { t: i },
    }));
    const n = await writeChanges(changes, newBatch, fp);
    expect(n).toBe(401);
    expect(batches.map((b) => b.updates.length)).toEqual([400, 1]);
    expect(batches.every((b) => b.committed)).toBe(true);
  });
});

describe("rewriteValue placeholder mode (source gone)", () => {
  const mode = { placeholder: "/placeholder.svg" };

  it("replaces a whole url with the placeholder and still lists the file", () => {
    const r = rewriteValue(url("users/1.png"), mode);
    expect(r.value).toBe("/placeholder.svg");
    expect(r.files).toEqual(["users/1.png"]);
  });

  it("replaces urls nested in objects, arrays and long text", () => {
    const r = rewriteValue(
      { foto: url("users/1.png"), extra: [url("blog/2.png")], teks: `lihat ${url("blog/3.png")}. selesai`, nama: "Budi" },
      mode
    );
    expect(r.value).toEqual({
      foto: "/placeholder.svg",
      extra: ["/placeholder.svg"],
      teks: "lihat /placeholder.svg. selesai",
      nama: "Budi",
    });
  });

  it("leaves values without a supabase url untouched (same reference)", () => {
    const input = { foto: "/uploads/users/1.png" };
    expect(rewriteValue(input, mode).value).toBe(input);
  });
});
