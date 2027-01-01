/**
 * Stands in for the GitHub CLI in the demo (`with-demo.mjs`), so that no account is read and nothing is asked
 * to GitHub: node demo-gh.mjs <pull-requests.json> <arguments of gh>
 * The file maps a branch to what `gh pr view --json` says of its pull request. Without it, nobody is signed in.
 */
import { existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args[0];
const group = args[1];
const action = args[2];
const rest = args.slice(3);
if (!existsSync(file)) {
  console.error("To get started with GitHub CLI, please run:  gh auth login");
  process.exit(4);
}
const pulls = JSON.parse(readFileSync(file, "utf8"));
const head = rest.find((arg) => arg.startsWith("--head="))?.slice("--head=".length);
const found =
  group !== "pr" ? null
  : action === "list" ? [pulls[head]].filter(Boolean).map(({ number, state }) => ({ number, state, headRepositoryOwner: { login: "example" }, headRepository: { name: "yume", nameWithOwner: "example/yume" } }))
  : action === "view" ? Object.values(pulls).find(({ number }) => String(number) === rest.find((arg) => /^\d+$/.test(arg)))
  : null;
if (!found) {
  console.error("The demo has no answer to that.");
  process.exit(1);
}
console.log(JSON.stringify(found));
