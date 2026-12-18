import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));
vi.mock("@/lib/firebase/services", () => ({
  getPemiluConfig: vi.fn(),
  checkUserVoted: vi.fn(),
  submitVote: vi.fn(),
}));

import { getToken } from "next-auth/jwt";
import { getPemiluConfig, checkUserVoted, submitVote } from "@/lib/firebase/services";
import { POST } from "./route";

const vote = (body: Record<string, unknown>) =>
  POST(
    new NextRequest("http://localhost/dashboard/api/pemilu/vote", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  );

beforeEach(() => {
  vi.mocked(getToken).mockReset();
  vi.mocked(getPemiluConfig).mockReset().mockResolvedValue({ data: { isVotingOpen: true } } as never);
  vi.mocked(checkUserVoted).mockReset().mockResolvedValue(false as never);
  vi.mocked(submitVote).mockReset().mockResolvedValue({ success: true } as never);
});

describe("POST /dashboard/api/pemilu/vote", () => {
  it("returns 401 without a session and never records a vote", async () => {
    vi.mocked(getToken).mockResolvedValue(null);
    const res = await vote({ userId: "abc", paslonId: "p1" });
    expect(res.status).toBe(401);
    expect(submitVote).not.toHaveBeenCalled();
  });

  it("uses the session user id and ignores a userId sent in the body", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "abc" } as never);
    const res = await vote({ userId: "orang-lain", paslonId: "p1", userProfile: { nama: "Budi" } });
    expect(res.status).toBe(200);
    expect(checkUserVoted).toHaveBeenCalledWith("abc");
    expect(submitVote).toHaveBeenCalledWith("abc", "p1", { nama: "Budi" });
  });

  it("returns 400 when paslonId is missing", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "abc" } as never);
    expect((await vote({})).status).toBe(400);
  });

  it("returns 403 when voting is closed", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "abc" } as never);
    vi.mocked(getPemiluConfig).mockResolvedValue({ data: { isVotingOpen: false } } as never);
    expect((await vote({ paslonId: "p1" })).status).toBe(403);
    expect(submitVote).not.toHaveBeenCalled();
  });

  it("returns 403 when the user already voted", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "abc" } as never);
    vi.mocked(checkUserVoted).mockResolvedValue(true as never);
    expect((await vote({ paslonId: "p1" })).status).toBe(403);
    expect(submitVote).not.toHaveBeenCalled();
  });
});
