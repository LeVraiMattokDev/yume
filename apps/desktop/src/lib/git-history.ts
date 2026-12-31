import { fold, type GitLogEntry } from "@yume/protocol";

/** Match each word against the subject, author or full id without changing Git's order. */
export function findCommits(entries: GitLogEntry[], query: string): GitLogEntry[] {
  const words = fold(query).trim().split(/\s+/);
  if (!words[0]) return entries;
  return entries.filter(({ author, subject, hash }) => {
    const text = fold(`${subject} ${author} ${hash}`);
    return words.every((word) => text.includes(word));
  });
}
