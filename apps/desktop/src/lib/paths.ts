/** Abrège le dossier personnel du daemon en « ~ » (affichage uniquement). */
export function displayPath(path: string | undefined, homeDir: string | undefined): string {
  if (!path) return "";
  if (!homeDir) return path;
  const home = homeDir.replace(/[\\/]+$/, "");
  if (path === home) return "~";
  for (const sep of ["/", "\\"]) if (path.startsWith(home + sep)) return "~" + sep + path.slice(home.length + 1);
  return path;
}

/** Retire le dossier de travail d'un chemin (affichage relatif au thread). */
export function relativeTo(path: string, cwd: string | undefined): string {
  if (!cwd) return path;
  const root = cwd.replace(/[\\/]+$/, "");
  return path.split(root + "/").join("").split(root + "\\").join("");
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}
