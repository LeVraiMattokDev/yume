import { cx } from "@yume/ui";
import type { GitFileChange } from "@yume/protocol";
import { useT } from "../i18n/index.ts";

/** Labels live in i18n: `t.git.status[status]`. */
const LETTER: Record<GitFileChange["status"], { letter: string; color: string }> = {
  added: { letter: "A", color: "bg-leaf/14 text-leaf-ink" },
  untracked: { letter: "U", color: "bg-leaf/14 text-leaf-ink" },
  modified: { letter: "M", color: "bg-sky/12 text-sky-ink" },
  deleted: { letter: "D", color: "bg-ember/12 text-ember-ink" },
  renamed: { letter: "R", color: "bg-sky/12 text-sky-ink" },
  conflicted: { letter: "!", color: "bg-glow/30 text-ink" },
};

/** What happened to a file, as one letter in its color. */
export function FileStatus({ status, className }: { status: GitFileChange["status"]; className: string }) {
  const t = useT();
  const { letter, color } = LETTER[status];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-icon font-mono text-2xs font-semibold", color, className)} title={t.git.status[status]}>
      <span aria-hidden>{letter}</span>
      <span className="sr-only">{t.git.status[status]}</span>
    </span>
  );
}
