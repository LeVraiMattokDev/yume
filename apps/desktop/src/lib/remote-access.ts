/** Ways to reach Yume's MCP server from a remote assistant (Grok Bot, OpenBot or any MCP client). */
export type Recipe = {
  id: "tailscale" | "cloudflare" | "vps" | "ssh";
  label: string;
  /** Title of the command block (defaults to "Run"). */
  file?: string;
  command: (port: number, host: string) => string;
  url: (port: number, host: string, tailnetHost?: string | null) => string;
  /** Reached through a public address the daemon must announce (YUME_PUBLIC_URL). False: a local tunnel. */
  announce: boolean;
};

export const RECIPES: Recipe[] = [
  { id: "tailscale", label: "Tailscale", command: (port) => `tailscale funnel --bg ${port}`, url: (_port, host, tailnetHost) => `https://${tailnetHost ?? `${host}.<tailnet>.ts.net`}/mcp`, announce: true },
  { id: "cloudflare", label: "Cloudflare", command: (port) => `cloudflared tunnel --url http://127.0.0.1:${port}`, url: () => "https://<name>.trycloudflare.com/mcp", announce: true },
  {
    id: "vps",
    label: "VPS",
    file: "Caddyfile",
    command: (port) => `yume.example.com {\n  reverse_proxy 127.0.0.1:${port}\n}`,
    url: () => "https://yume.example.com/mcp",
    announce: true,
  },
  { id: "ssh", label: "SSH", command: (port, host) => `ssh -N -L ${port}:127.0.0.1:${port} me@${host}`, url: (port) => `http://127.0.0.1:${port}/mcp`, announce: false },
];

/**
 * The URL to paste into the bot. Public recipes use the address the daemon announces once it is set;
 * an SSH tunnel is always reached on its local end, whatever public address exists.
 */
export function botEndpoint(recipe: Recipe, publicUrl: string | null | undefined, port: number, host: string, tailnetHost?: string | null): { url: string; live: boolean } {
  if (recipe.announce && publicUrl) return { url: publicUrl, live: true };
  return { url: recipe.url(port, host, tailnetHost), live: false };
}

const DOTS = "•".repeat(12);

/** A token on screen: hidden entirely when short, only its last 3 characters when long enough to spare them. */
export function maskToken(token: string): string {
  if (!token) return "";
  return token.length < 16 ? DOTS : `${DOTS}${token.slice(-3)}`;
}
