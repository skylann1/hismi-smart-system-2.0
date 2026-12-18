import { describe, it, expect } from "vitest";
import { omitPassword } from "./sanitizeUser";

describe("omitPassword", () => {
  it("removes the password field and keeps everything else", () => {
    const out = omitPassword({ id: "1", nama: "Budi", password: "$2a$hash", access: ["1"] });
    expect(out).toEqual({ id: "1", nama: "Budi", access: ["1"] });
    expect("password" in out).toBe(false);
  });

  it("does not mutate its input", () => {
    const input = { id: "1", password: "x" };
    omitPassword(input);
    expect(input.password).toBe("x");
  });
});
