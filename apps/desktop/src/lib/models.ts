/**
 * The model name shown next to its agent in the composer. The vendor word the agent's name
 * already says is dropped: "Claude Code" with "Claude Opus 5.5" reads "Opus 5.5".
 * The name stays whole when what is left would not read as a name ("Gemini 4 Neon").
 */
export function compactModel(provider: string, model: string): string {
  const vendor = provider.trim().split(/\s+/)[0] ?? "";
  if (!vendor || !model.toLowerCase().startsWith(`${vendor.toLowerCase()} `)) return model;
  const rest = model.slice(vendor.length).trim();
  return /^\p{L}/u.test(rest) ? rest : model;
}
