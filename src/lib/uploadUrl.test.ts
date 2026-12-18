import { describe, it, expect } from "vitest";
import { isLocalUploadUrl } from "./uploadUrl";

describe("isLocalUploadUrl", () => {
  it("accepts a stored file in the expected folder", () => {
    expect(isLocalUploadUrl("/uploads/payment-proofs/1700000000000-ab12.png", "payment-proofs")).toBe(true);
  });

  it.each([
    ["https://evil.example/pixel.png"],
    ["//evil.example/pixel.png"],
    ["/uploads/users/1.png"],
    ["/uploads/payment-proofs/../users/1.png"],
    ["/uploads/payment-proofs/.hidden"],
    ["/uploads/payment-proofs/a/b.png"],
    ["/dashboard/api/anggota/delete?id=1"],
    [""],
  ])("rejects %s for payment-proofs", (url) => {
    expect(isLocalUploadUrl(url, "payment-proofs")).toBe(false);
  });

  it("rejects non-string input", () => {
    expect(isLocalUploadUrl(undefined, "payment-proofs")).toBe(false);
    expect(isLocalUploadUrl({ url: "/uploads/payment-proofs/1.png" }, "payment-proofs")).toBe(false);
  });
});
