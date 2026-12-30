import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RpcParams, RpcResult } from "@yume/protocol";

const targets = ["agents", "claude", "gemini"] as const;
const valid = (name: string) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 64 && !/^(con|aux|prn|nul|com\d|lpt\d|synced)$/.test(name);
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

async function owned(dir: string) {
  const files = [join(dir, ".yume-skill"), join(dir, "SKILL.md")];
  if (!(await lstat(dir)).isDirectory()) return false;
  for (const file of files) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 262144) return false;
  }
  const [mark, text] = await Promise.all(files.map((file) => readFile(file, "utf8")));
  return mark === digest(text!);
}

export async function manageSkills(p: RpcParams<"skills.manage">, home = homedir()): Promise<RpcResult<"skills.manage">> {
  const root = (target: string) => join(home, "." + target, "skills");
  if (p.action === "install") {
    const text = p.text.trim().replace(/\r\n/g, "\n");
    const header = /^---\n([\s\S]*?)\n---\n(?=\s*\S)/.exec(text)?.[1] ?? "";
    const name = /^name:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*$/m.exec(header)?.[1] ?? "";
    if (!valid(name) || !/^description:[ \t]*\S/m.test(header)) throw new Error("SKILL.md: name, description + Markdown");
    const dir = join(root(p.target), name);
    await mkdir(root(p.target), { recursive: true });
    await mkdir(dir); // Never merge into an existing skill.
    await writeFile(join(dir, "SKILL.md"), text, { flag: "wx" });
    await writeFile(join(dir, ".yume-skill"), digest(text), { flag: "wx" });
  } else if (p.action === "remove") {
    if (!valid(p.name)) throw new Error("Invalid skill name");
    const dir = join(root(p.target), p.name);
    if (!(await owned(dir)) || (await readdir(dir)).length !== 2) throw new Error("Skill modified outside Yume");
    await unlink(join(dir, "SKILL.md"));
    await unlink(join(dir, ".yume-skill"));
    await rmdir(dir);
  }
  const skills: RpcResult<"skills.manage"> = [];
  for (const target of targets) {
    for (const name of await readdir(root(target)).catch(() => [])) {
      if (valid(name) && await owned(join(root(target), name)).catch(() => false)) skills.push({ target, name });
    }
  }
  return skills;
}
