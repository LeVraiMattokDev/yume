/**
 * Stands in for the GitHub CLI in the demo (`with-demo.mjs`), so that no account is read and nothing is asked
 * to GitHub: node demo-gh.mjs <pull-requests.json> <arguments of gh>
 * The file maps a branch to what `gh pr view --json` says of its pull request. Without it, nobody is signed in.
 */
import { existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args[0];
const rest = args.slice(1);
if (!existsSync(file)) {
  console.error("To get started with GitHub CLI, please run:  gh auth login");
  process.exit(4);
}
const pulls = JSON.parse(readFileSync(file, "utf8"));
if (rest[0] === "repo") {
  console.log(JSON.stringify({ parent: null }));
  process.exit(0);
}
if (rest[0] === "api") {
  const head = rest.find((arg) => arg.startsWith("head="))?.slice("head=".length) ?? "";
  const branch = head.includes(":") ? head.slice(head.indexOf(":") + 1) : head;
  const pull = pulls[branch];
  console.log(JSON.stringify(pull ? [{
    number: pull.number,
    state: String(pull.state).toLowerCase() === "open" ? "open" : "closed",
    head: { repo: { name: "yume", full_name: "example/yume", owner: { login: "example" } } },
  }] : []));
  process.exit(0);
}
const found = rest[0] === "pr" && rest[1] === "view"
  ? Object.values(pulls).find(({ number }) => String(number) === rest.find((arg) => /^\d+$/.test(arg)))
  : null;
if (!found) {
  console.error("The demo has no answer to that.");
  process.exit(1);
}
console.log(JSON.stringify(found));
