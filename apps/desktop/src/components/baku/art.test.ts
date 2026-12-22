/// <reference types="node" />
import { readFileSync } from "node:fs";
import { BAKU_COATS } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import coats from "./coats.json";

const picture = (name: string) => readFileSync(new URL(`../../../public/bakus/${name}.webp`, import.meta.url));

describe("Baku pictures", () => {
  it("lists the coats in the order of the portraits, which are found by their place", () => {
    expect(Object.keys(coats)).toEqual([...BAKU_COATS]);
  });
  it("has the awake and the sleeping pose of every coat", () => {
    for (const name of ["portraits", ...BAKU_COATS.flatMap((coat) => [coat, `${coat}-asleep`])]) {
      expect(picture(name).toString("latin1", 8, 12), name).toBe("WEBP");
    }
  });
});
