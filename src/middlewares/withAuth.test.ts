import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

import { getToken } from "next-auth/jwt";
import withAuth from "./withAuth";

const next = vi.fn(() => NextResponse.next());
const run = (url: string) =>
  withAuth(next as never, ["/dashboard"])(new NextRequest(url), {} as never);

const original = process.env.NEXTAUTH_URL;
beforeEach(() => {
  vi.mocked(getToken).mockReset();
  next.mockClear();
});
afterEach(() => {
  if (original === undefined) delete process.env.NEXTAUTH_URL;
  else process.env.NEXTAUTH_URL = original;
});

describe("withAuth redirects behind a reverse proxy", () => {
  it("sends anonymous users to the public login URL, not the container host", async () => {
    process.env.NEXTAUTH_URL = "https://himsikaliabang.my.id";
    vi.mocked(getToken).mockResolvedValue(null);
    const res = await run("https://0.0.0.0:3000/dashboard/anggota?x=1");
    const location = new URL(res!.headers.get("location")!);
    expect(location.origin).toBe("https://himsikaliabang.my.id");
    expect(location.pathname).toBe("/member/login");
    const callback = decodeURI(location.searchParams.get("callbackUrl")!);
    expect(callback).toBe("https://himsikaliabang.my.id/dashboard/anggota?x=1");
  });

  it("redirects role-restricted users back to the public /dashboard", async () => {
    process.env.NEXTAUTH_URL = "https://himsikaliabang.my.id";
    vi.mocked(getToken).mockResolvedValue({ access: ["1"] } as never);
    const res = await run("https://0.0.0.0:3000/dashboard/settings");
    expect(res!.headers.get("location")).toBe("https://himsikaliabang.my.id/dashboard");
  });

  it("keeps using the request origin when NEXTAUTH_URL is not set (local dev)", async () => {
    delete process.env.NEXTAUTH_URL;
    vi.mocked(getToken).mockResolvedValue(null);
    const res = await run("http://localhost:3000/dashboard");
    expect(new URL(res!.headers.get("location")!).origin).toBe("http://localhost:3000");
  });

  it("does not redirect a permitted user", async () => {
    vi.mocked(getToken).mockResolvedValue({ access: ["-"] } as never);
    await run("https://0.0.0.0:3000/dashboard/settings");
    expect(next).toHaveBeenCalledOnce();
  });
});
