import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/firebase/services", () => ({
  getData: vi.fn(async () => ({
    success: true,
    datas: [
      { id: "u1", nama: "Budi", password: "$2a$hash1" },
      { id: "u2", nama: "Sari", password: "$2a$hash2" },
    ],
  })),
  getDataById: vi.fn(async (_c: string, id: string) => ({
    success: true,
    data: { id, nama: "Budi", password: "$2a$hash1" },
  })),
}));

import { GET } from "./route";

describe("GET /dashboard/api/anggota", () => {
  it("never returns password hashes in the list", async () => {
    const res = await GET(new NextRequest("http://localhost/dashboard/api/anggota"));
    const body = await res.json();
    expect(body.data).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain("password");
    expect(JSON.stringify(body)).not.toContain("$2a$");
  });

  it("never returns the password hash for a single user", async () => {
    const res = await GET(new NextRequest("http://localhost/dashboard/api/anggota?id=u1"));
    const body = await res.json();
    expect(body.data.nama).toBe("Budi");
    expect(JSON.stringify(body)).not.toContain("password");
  });
});
