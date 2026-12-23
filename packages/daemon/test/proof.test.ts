import { expect, it } from "vitest";
import { proofOf } from "@yume/protocol";

it("signs like the desktop shell", async () => {
  // The same values as in apps/desktop/src-tauri/src/lib.rs.
  expect(await proofOf("token", "health:abc")).toBe("4144c5da1004072110d33821cc09ef0953b6a9e3790abc6c88ee4e7658f44dcd");
});
