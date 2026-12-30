import { mkdtemp, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { manageSkills } from "../src/skills.ts";

it("installs standalone skills without overwriting user files", async () => {
  const home = await mkdtemp(join(tmpdir(), "yume-skills-"));
  const text = "---\nname: review\ndescription: Review changes\n---\nRead the diff.";
  const install = { action: "install", target: "agents", text } as const;
  const remove = { action: "remove", target: "agents", name: "review" } as const;
  try {
    await expect(manageSkills({ ...install, text: text.replace("review", "../bad") }, home)).rejects.toThrow();
    expect(await manageSkills(install, home)).toEqual([{ target: "agents", name: "review" }]);
    await expect(manageSkills(install, home)).rejects.toThrow();
    expect(await manageSkills(remove, home)).toEqual([]);
    await manageSkills(install, home);
    await appendFile(join(home, ".agents/skills/review/SKILL.md"), "Updated");
    await expect(manageSkills(remove, home)).rejects.toThrow();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
