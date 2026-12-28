import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { CONTRIBUTORS } from "./contributors.ts";

it("lists each contributor once, with a picture named exactly like the login", () => {
  // Read from the folder: Windows and macOS would find a file whose case is wrong, Linux would not.
  const pictures = readdirSync(new URL("../../public/contributors", import.meta.url));
  expect(pictures.sort()).toEqual(CONTRIBUTORS.map(({ login }) => `${login}.png`).sort());
});
