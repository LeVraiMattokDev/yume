// Unmodified @lobehub/icons-static-svg 1.107.0 (https://github.com/lobehub/lobe-icons).
// Vite resolves these to URLs and Metro to native asset IDs.
import antigravity from "./logos/antigravity-color.svg";
import claude from "./logos/claudecode-color.svg";
import codex from "./logos/codex-color.svg";
import cursor from "./logos/cursor.svg";
import gemini from "./logos/geminicli-color.svg";
import mistral from "./logos/mistral-color.svg";

const logos = new Map(Object.entries({
  "claude-code": claude,
  codex,
  gemini,
  cursor,
  antigravity,
  "mistral-vibe": mistral,
}));

export const agentLogo = (id: string) => logos.get(id);
