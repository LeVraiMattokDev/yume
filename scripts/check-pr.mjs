import { execFileSync } from "node:child_process";

export function validSubject(subject) {
  return /^(feat|fix|build|chore|ci|docs|perf|refactor|revert|style|test)(\([\w./-]+\))?!?: \S.*$/u.test(subject);
}

if (import.meta.main) {
  const { PR_TITLE, BASE_SHA, HEAD_SHA } = process.env;
  const log = execFileSync("git", [
    "log", "--no-merges", "--format=%h %s", BASE_SHA + ".." + HEAD_SHA, "--",
  ], { encoding: "utf8" });

  function check(label, subject) {
    if (!validSubject(subject)) {
      console.error(label + " needs an English Conventional Commit subject, e.g. fix(ui): restore focus");
      process.exitCode = 1;
    }
  }

  check("PR title", PR_TITLE);
  for (const line of log.split("\n").filter(Boolean)) {
    const space = line.indexOf(" ");
    check("Commit " + line.slice(0, space), line.slice(space + 1));
  }
}
