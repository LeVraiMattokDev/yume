import { cx } from "@yume/ui";

/** A path on one line. When it is too long its folders give way first: the name of the file is what tells it. */
export function FilePath({ path, className }: { path: string; className?: string }) {
  const slash = path.lastIndexOf("/");
  return (
    <span className={cx("flex min-w-0 flex-1 font-mono", className)} title={path}>
      {slash > 0 && <span className="min-w-[2ch] truncate text-ink-mute">{path.slice(0, slash)}</span>}
      <span className={cx("shrink-0 truncate text-ink", slash > 0 ? "max-w-[calc(100%-2ch)]" : "max-w-full")}>
        {slash > 0 && <span className="text-ink-mute">/</span>}
        {path.slice(slash + 1)}
      </span>
    </span>
  );
}
