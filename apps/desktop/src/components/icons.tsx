import type { SVGProps } from "react";

/**
 * Yume icon set, drawn for Yume on a 20 px grid and tuned for 14 to 18 px.
 * One language for every glyph: 1.6 stroke, round caps and joins, 2 to 3 px corner radii,
 * soft curves instead of sharp angles, and small filled "moon dots" as accents (branch nodes,
 * gauge hub, alert point). Shapes sit on whole or half pixels so they stay crisp when scaled.
 */
function Icon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

type P = SVGProps<SVGSVGElement>;

/* Actions */

export const IconSend = (p: P) => (
  <Icon {...p}>
    <path d="M10 15.25V5.5" />
    <path d="M5.75 9.5 10 5.25l4.25 4.25" />
  </Icon>
);

export const IconStop = (p: P) => (
  <Icon {...p}>
    <rect x="6.25" y="6.25" width="7.5" height="7.5" rx="2.1" fill="currentColor" stroke="none" />
  </Icon>
);

/** Steer the running turn: a path that bends toward a new direction. */
export const IconSteer = (p: P) => (
  <Icon {...p}>
    <path d="M6 15.25v-4a3.5 3.5 0 0 1 3.5-3.5h5.25" />
    <path d="m11.75 4.5 3.25 3.25L11.75 11" />
  </Icon>
);
/** Lines waiting their turn: send after the reply. */
export const IconQueue = (p: P) => (
  <Icon {...p}>
    <path d="M4.5 5.75h11" />
    <path d="M4.5 10h11" />
    <path d="M4.5 14.25h5.5" />
    <path d="m13 12.25 2.25 2-2.25 2" />
  </Icon>
);

export const IconPlus = (p: P) => (
  <Icon {...p}>
    <path d="M10 5v10M5 10h10" />
  </Icon>
);

export const IconMinus = (p: P) => (
  <Icon {...p}>
    <path d="M5.5 10h9" />
  </Icon>
);

export const IconClose = (p: P) => (
  <Icon {...p}>
    <path d="m6.25 6.25 7.5 7.5M13.75 6.25l-7.5 7.5" />
  </Icon>
);

export const IconChevron = (p: P) => (
  <Icon {...p}>
    <path d="m6.75 8.4 3.25 3.2 3.25-3.2" />
  </Icon>
);

/** Back and forward: a short shaft with a soft head, as in the browser tool. */
export const IconBack = (p: P) => (
  <Icon {...p}>
    <path d="M15 10H5.5" />
    <path d="m9 6-4 4 4 4" />
  </Icon>
);

export const IconForward = (p: P) => (
  <Icon {...p}>
    <path d="M5 10h9.5" />
    <path d="m11 6 4 4-4 4" />
  </Icon>
);

/** Open outside Yume: a page with an arrow leaving its corner. */
export const IconExternal = (p: P) => (
  <Icon {...p}>
    <path d="M9 4.75H6.25a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V11" />
    <path d="M11.5 4.25h4.25V8.5" />
    <path d="m15.5 4.5-6 6" />
  </Icon>
);

/** Tools panel: a sheet with its right side set apart, a moon dot on the edge. */
export const IconPanel = (p: P) => (
  <Icon {...p}>
    <rect x="3.25" y="4.25" width="13.5" height="11.5" rx="2.6" />
    <path d="M12 4.5v11" />
    <circle cx="14.4" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconCheck = (p: P) => (
  <Icon {...p}>
    <path d="m5.5 10.4 2.9 2.85L14.5 7" />
  </Icon>
);

export const IconMore = (p: P) => (
  <Icon {...p}>
    <circle cx="5.5" cy="10" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="10" r="1.15" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconMessage = (p: P) => (
  <Icon {...p}>
    <path d="M6.25 4.25h7.5a2.5 2.5 0 0 1 2.5 2.5v4.5a2.5 2.5 0 0 1-2.5 2.5H10.5l-3.5 2.75v-2.75h-.75a2.5 2.5 0 0 1-2.5-2.5v-4.5a2.5 2.5 0 0 1 2.5-2.5Z" />
  </Icon>
);

export const IconFilter = (p: P) => (
  <Icon {...p}>
    <path d="M3 5.25h14M5.5 10h9M8.25 14.75h3.5" />
  </Icon>
);

export const IconSearch = (p: P) => (
  <Icon {...p}>
    <circle cx="9" cy="9" r="4.9" />
    <path d="m12.6 12.6 3.4 3.4" />
  </Icon>
);

export const IconRefresh = (p: P) => (
  <Icon {...p}>
    <path d="M15.25 9.25a5.3 5.3 0 0 0-9.6-2.6" />
    <path d="M4.75 10.75a5.3 5.3 0 0 0 9.6 2.6" />
    <path d="M5.25 3.9v2.9h2.9M14.75 16.1v-2.9h-2.9" />
  </Icon>
);

/** Restart a process: one arrow coming back around to a fresh start. */
export const IconRestart = (p: P) => (
  <Icon {...p}>
    <path d="M5.1 7.25a5.4 5.4 0 1 1-.55 4.5" />
    <path d="M4.5 3.9v3.6h3.6" />
  </Icon>
);

/** Plan: a short checklist, one row done. */
export const IconPlan = (p: P) => (
  <Icon {...p}>
    <path d="m4 6.25 1.2 1.2L7.4 5.2" />
    <path d="M10 6.25h6" />
    <circle cx="5.6" cy="13.75" r="1.35" />
    <path d="M10 13.75h6" />
  </Icon>
);

/** Jump down to the latest message. */
export const IconArrowDown = (p: P) => (
  <Icon {...p}>
    <path d="M10 4.75v10.5" />
    <path d="m5.75 11 4.25 4.25L14.25 11" />
  </Icon>
);

export const IconCopy = (p: P) => (
  <Icon {...p}>
    <rect x="7.25" y="7.25" width="9" height="9" rx="2.4" />
    <path d="M12.75 7.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v4.5A2.25 2.25 0 0 0 6 12.75h1.25" />
  </Icon>
);

export const IconPencil = (p: P) => (
  <Icon {...p}>
    <path d="M12.6 4.6a1.85 1.85 0 0 1 2.8 2.8l-7.7 7.7-3.45.85.85-3.45 7.5-7.9Z" />
    <path d="m11.4 5.9 2.7 2.7" />
  </Icon>
);

/** A loaded brush, for what the agent is asked to design. */
export const IconBrush = (p: P) => (
  <Icon {...p}>
    <path d="m9.6 10.4 6.15-6.15" />
    <path d="M9.3 10.7c-2.2-1-4.3.1-4.6 2.4-.15 1.1-.6 1.9-1.45 2.4 2.7 1 6.6.6 7.35-2.2.3-1.1-.2-2.1-1.3-2.6Z" fill="currentColor" fillOpacity=".18" />
  </Icon>
);

export const IconInfo = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M10 9.5v3.9" />
    <circle cx="10" cy="6.7" r=".95" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconTrash = (p: P) => (
  <Icon {...p}>
    <path d="M4.25 6h11.5" />
    <path d="M8 6V4.9c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9V6" />
    <path d="m5.75 6 .6 8.6a1.6 1.6 0 0 0 1.6 1.5h4.1a1.6 1.6 0 0 0 1.6-1.5l.6-8.6" />
  </Icon>
);

export const IconArchive = (p: P) => (
  <Icon {...p}>
    <rect x="3.25" y="4" width="13.5" height="3.75" rx="1.5" />
    <path d="M4.75 7.75v6a2.25 2.25 0 0 0 2.25 2.25h6a2.25 2.25 0 0 0 2.25-2.25v-6" />
    <path d="M8.5 11h3" />
  </Icon>
);

/** Back out of the archive: the box with an arrow rising from it. */
export const IconUnarchive = (p: P) => (
  <Icon {...p}>
    <rect x="3.25" y="4" width="13.5" height="3.75" rx="1.5" />
    <path d="M4.75 7.75v6a2.25 2.25 0 0 0 2.25 2.25h6a2.25 2.25 0 0 0 2.25-2.25v-6" />
    <path d="M10 14.25V10.5" />
    <path d="m8.25 12 1.75-1.75L11.75 12" />
  </Icon>
);

export const IconPin = (p: P) => (
  <Icon {...p}>
    <path d="M7.25 3.75h5.5l-.75 4.5 2.5 2.75v1H5.5v-1L8 8.25Z" />
    <path d="M10 12v4.25" />
  </Icon>
);

export const IconDownload = (p: P) => (
  <Icon {...p}>
    <path d="M10 4v8.25" />
    <path d="m6.5 9 3.5 3.5L13.5 9" />
    <path d="M4.75 15.75h10.5" />
  </Icon>
);

/** Share or export a card: a tray with an arrow rising from it. */
export const IconShare = (p: P) => (
  <Icon {...p}>
    <path d="M10 12.25V4" />
    <path d="m6.75 7.25 3.25-3.25 3.25 3.25" />
    <path d="M4.5 11.75v2a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2" />
  </Icon>
);

export const IconPaperclip = (p: P) => (
  <Icon {...p}>
    <path d="m15.25 9.6-5.1 5.15a3.3 3.3 0 0 1-4.7-4.65l5.6-5.7a2.2 2.2 0 0 1 3.15 3.1l-5.5 5.6a1.1 1.1 0 0 1-1.55-1.55l4.85-4.95" />
  </Icon>
);

export const IconEye = (p: P) => (
  <Icon {...p}>
    <path d="M2.9 10.3a.8.8 0 0 1 0-.6C4.1 7 6.8 5.25 10 5.25S15.9 7 17.1 9.7a.8.8 0 0 1 0 .6c-1.2 2.7-3.9 4.45-7.1 4.45S4.1 13 2.9 10.3Z" />
    <circle cx="10" cy="10" r="2.1" />
  </Icon>
);

/** Cut: two rings, blades crossing. */
export const IconScissors = (p: P) => (
  <Icon {...p}>
    <circle cx="6" cy="14.25" r="2.25" />
    <circle cx="14" cy="14.25" r="2.25" />
    <path d="M7.6 12.6 14 4M12.4 12.6 6 4" />
  </Icon>
);

/** Paste: a clipboard with its clip and two lines. */
export const IconClipboard = (p: P) => (
  <Icon {...p}>
    <path d="M7.5 4.25H6.5a2 2 0 0 0-2 2v8.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-8.5a2 2 0 0 0-2-2h-1" />
    <rect x="7.5" y="2.75" width="5" height="3" rx="1" />
    <path d="M7.75 10h4.5M7.75 13h3" />
  </Icon>
);

/** Quote: the bar of a quotation beside its lines. */
export const IconQuote = (p: P) => (
  <Icon {...p}>
    <path d="M4.5 5v10" />
    <path d="M8.5 6.75h7M8.5 10h7M8.5 13.25h4" />
  </Icon>
);

/** Select all: the corners of a selection around two lines. */
export const IconSelectAll = (p: P) => (
  <Icon {...p}>
    <path d="M4 7.25V6a2 2 0 0 1 2-2h1.25M12.75 4H14a2 2 0 0 1 2 2v1.25M16 12.75V14a2 2 0 0 1-2 2h-1.25M7.25 16H6a2 2 0 0 1-2-2v-1.25" />
    <path d="M7.5 8.75h5M7.5 11.5h3.25" />
  </Icon>
);

/** Sub-agents: a thread that hands work to two others, nodes as moon dots. */
export const IconAgents = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="5" r="2" />
    <path d="M10 7v2.25M5.75 13.25v-1a2 2 0 0 1 2-2h4.5a2 2 0 0 1 2 2v1" />
    <circle cx="5.75" cy="15" r="1.75" fill="currentColor" stroke="none" />
    <circle cx="14.25" cy="15" r="1.75" fill="currentColor" stroke="none" />
  </Icon>
);

/* Places and things */

/** Local: the project folder, with its tab and a soft lip. */
export const IconFolder = (p: P) => (
  <Icon {...p}>
    <path d="M3.25 6.25A2.25 2.25 0 0 1 5.5 4h2.1c.55 0 1.05.25 1.4.65l.85 1.1h4.65a2.25 2.25 0 0 1 2.25 2.25v5.75A2.25 2.25 0 0 1 14.5 16h-9a2.25 2.25 0 0 1-2.25-2.25v-7.5Z" />
    <path d="M3.25 8.5h13.5" />
  </Icon>
);

/** Remove from Yume: the folder, let go (a minus on it, nothing crossed out). */
export const IconFolderMinus = (p: P) => (
  <Icon {...p}>
    <path d="M3.25 6.25A2.25 2.25 0 0 1 5.5 4h2.1c.55 0 1.05.25 1.4.65l.85 1.1h4.65a2.25 2.25 0 0 1 2.25 2.25v5.75A2.25 2.25 0 0 1 14.5 16h-9a2.25 2.25 0 0 1-2.25-2.25v-7.5Z" />
    <path d="M7.75 11.25h4.5" />
  </Icon>
);

/** Worktree: a branch leaving the trunk on a smooth curve, nodes as moon dots. */
export const IconBranch = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 6.6v6.8" />
    <path d="M13.5 8.9v.35a3.65 3.65 0 0 1-3.65 3.65H6.5" />
    <circle cx="6.5" cy="5" r="1.75" fill="currentColor" stroke="none" />
    <circle cx="6.5" cy="15" r="1.75" />
    <circle cx="13.5" cy="7.1" r="1.75" />
  </Icon>
);

export const IconHome = (p: P) => (
  <Icon {...p}>
    <path d="M3.75 9.1 9.1 4.6a1.4 1.4 0 0 1 1.8 0l5.35 4.5" />
    <path d="M5.5 7.9v6.1A2 2 0 0 0 7.5 16h5a2 2 0 0 0 2-2V7.9" />
    <path d="M8.5 16v-2.6a1.5 1.5 0 0 1 3 0V16" />
  </Icon>
);

/** Dictation: a microphone. */
export const IconMic = (p: P) => (
  <Icon {...p}>
    <rect x="7.25" y="3" width="5.5" height="9" rx="2.75" />
    <path d="M4.75 9.5a5.25 5.25 0 0 0 10.5 0M10 14.75V17" />
  </Icon>
);

/** AppShot: a screen with a shutter corner. */
export const IconCamera = (p: P) => (
  <Icon {...p}>
    <path d="M4.25 6.25h2.1l1.15-1.75h5l1.15 1.75h2.1c.7 0 1.25.55 1.25 1.25v6.75c0 .7-.55 1.25-1.25 1.25H4.25c-.7 0-1.25-.55-1.25-1.25V7.5c0-.7.55-1.25 1.25-1.25Z" />
    <circle cx="10" cy="10.75" r="2.6" />
  </Icon>
);

export const IconFile = (p: P) => (
  <Icon {...p}>
    <path d="M5.75 3.5h4.9c.45 0 .9.2 1.2.5l2.65 2.65c.3.3.5.75.5 1.2v6.4a2.25 2.25 0 0 1-2.25 2.25h-7a2.25 2.25 0 0 1-2.25-2.25V5.75A2.25 2.25 0 0 1 5.75 3.5Z" />
    <path d="M11 3.75V6.5c0 .55.45 1 1 1h2.75" />
  </Icon>
);

export const IconCode = (p: P) => (
  <Icon {...p}>
    <path d="M7.25 6.25 3.5 10l3.75 3.75M12.75 6.25 16.5 10l-3.75 3.75" />
  </Icon>
);

export const IconTerminal = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="4" width="14" height="12" rx="3" />
    <path d="m6.5 8.1 2.1 1.9-2.1 1.9" />
    <path d="M10.75 12h2.75" />
  </Icon>
);

export const IconKeyboard = (p: P) => (
  <Icon {...p}>
    <rect x="2.5" y="5" width="15" height="10" rx="2.5" />
    <path d="M7.5 12h5" />
    <path d="M6 8.5h.01M8.67 8.5h.01M11.33 8.5h.01M14 8.5h.01" />
  </Icon>
);

/** Tool call: a prompt and a cursor, the terminal without its frame. */
export const IconTool = (p: P) => (
  <Icon {...p}>
    <path d="m5 6.5 3.5 3.5L5 13.5" />
    <path d="M10.5 13.75h4.5" />
  </Icon>
);

export const IconDiff = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 4v5M4 6.5h5" />
    <path d="M11 13.5h5" />
    <path d="m14.5 4.5-9 11" />
  </Icon>
);

export const IconGlobe = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M3.5 10h13" />
    <path d="M10 3.25c1.8 1.9 2.6 4.1 2.6 6.75S11.8 14.85 10 16.75C8.2 14.85 7.4 12.65 7.4 10S8.2 5.15 10 3.25Z" />
  </Icon>
);

/** MCP server: a plug, prongs and cord on the center line. */
export const IconPlug = (p: P) => (
  <Icon {...p}>
    <path d="M7.75 3.5v2.75M12.25 3.5v2.75" />
    <path d="M5.5 6.25h9v2.5a4.5 4.5 0 0 1-9 0v-2.5Z" />
    <path d="M10 13.25v3.25" />
  </Icon>
);

/* Status */

export const IconAlert = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M10 6.6v3.9" />
    <circle cx="10" cy="13.3" r=".95" fill="currentColor" stroke="none" />
  </Icon>
);

/**
 * Reasoning effort: five rising bars, lit up to the level (1 to 5). No level (the agent's own
 * setting): every bar half lit.
 */
export const IconEffort = ({ level, ...p }: P & { level: number | null }) => (
  <Icon {...p}>
    {[13.5, 11.5, 9.5, 7.5, 5.5].map((top, i) => (
      <path key={top} d={`M${3 + i * 3.5} 16V${top}`} strokeWidth="1.9" opacity={level === null ? 0.6 : i < level ? 1 : 0.25} />
    ))}
  </Icon>
);

export const IconShield = (p: P) => (
  <Icon {...p}>
    <path d="M9.4 3.2a1.6 1.6 0 0 1 1.2 0l4.2 1.6c.6.25 1 .8 1 1.45v3.1c0 3.25-2.2 6-5.8 7.45-3.6-1.45-5.8-4.2-5.8-7.45v-3.1c0-.65.4-1.2 1-1.45l4.2-1.6Z" />
  </Icon>
);

/** Compare: two sheets side by side, each with its moon dot. */
export const IconCompare = (p: P) => (
  <Icon {...p}>
    <rect x="3.25" y="4.25" width="5.5" height="11.5" rx="2" />
    <rect x="11.25" y="4.25" width="5.5" height="11.5" rx="2" />
    <circle cx="6" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="14" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
  </Icon>
);

/** What's new: a four point star with a small companion. */
export const IconSparkle = (p: P) => (
  <Icon {...p}>
    <path d="M9 4.5c.45 2.9 1.6 4.05 4.5 4.5-2.9.45-4.05 1.6-4.5 4.5-.45-2.9-1.6-4.05-4.5-4.5 2.9-.45 4.05-1.6 4.5-4.5Z" />
    <path d="M14.75 12.75v3M13.25 14.25h3" />
  </Icon>
);

/** Usage: a dial with a moon dot hub. */
export const IconGauge = (p: P) => (
  <Icon {...p}>
    <path d="M4.05 14.25a6.75 6.75 0 1 1 11.9 0" />
    <path d="m10 11 2.75-3" />
    <circle cx="10" cy="11.25" r="1.35" fill="currentColor" stroke="none" />
  </Icon>
);

/** Favorite model: filled once pinned. */
export const IconStar = ({ filled, ...p }: P & { filled?: boolean }) => (
  <Icon {...p}>
    <path d="m10 3.5 1.95 4.05 4.45.6-3.25 3.1.8 4.4L10 13.5l-3.95 2.15.8-4.4-3.25-3.1 4.45-.6L10 3.5Z" fill={filled ? "currentColor" : "none"} />
  </Icon>
);

/** Compact: two arrows press on a line. */
export const IconCompact = (p: P) => (
  <Icon {...p}>
    <path d="M4 10h12M10 3v4M8 5.25l2 2 2-2M10 17v-4M8 14.75l2-2 2 2" />
  </Icon>
);

/** Settings: two sliders, each with its knob. */
export const IconSettings = (p: P) => (
  <Icon {...p}>
    <path d="M3.75 7h5.5M14.25 7h2M3.75 13h2M10.75 13h5.5" />
    <circle cx="11.75" cy="7" r="2.1" />
    <circle cx="8.25" cy="13" r="2.1" />
  </Icon>
);

/* Theme */

export const IconSun = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="3.1" />
    <path d="M10 3.25v1.3M10 15.45v1.3M3.25 10h1.3M15.45 10h1.3M5.2 5.2l.9.9M13.9 13.9l.9.9M5.2 14.8l.9-.9M13.9 6.1l.9-.9" />
  </Icon>
);

export const IconCrescent = (p: P) => (
  <Icon {...p}>
    <path d="M15.6 12.3A6.25 6.25 0 0 1 7.7 4.4a6.25 6.25 0 1 0 7.9 7.9Z" />
  </Icon>
);

/** A screen on its foot. */
export const IconScreen = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="4" width="14" height="9.5" rx="2.4" />
    <path d="M7.5 16.5h5" />
  </Icon>
);

export const IconClock = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M10 6.5V10l2.4 1.6" />
  </Icon>
);

/** A page of notes with its corner folded. */
export const IconNote = (p: P) => (
  <Icon {...p}>
    <path d="M4.25 6A2.25 2.25 0 0 1 6.5 3.75h7A2.25 2.25 0 0 1 15.75 6v5.75l-4.5 4.5H6.5A2.25 2.25 0 0 1 4.25 14z" />
    <path d="M15.75 11.75h-2.5a2 2 0 0 0-2 2v2.5" />
    <path d="M7.25 7.25h5.5M7.25 10.25h2.75" />
  </Icon>
);

export const IconChat = (p: P) => (
  <Icon {...p}>
    <path d="M10 4c-4 0-7 2.5-7 5.75 0 1.75.9 3.3 2.3 4.35-.1.9-.45 1.7-1.05 2.4 1.3-.05 2.5-.45 3.45-1.15.75.15 1.5.2 2.3.2 4 0 7-2.55 7-5.8S14 4 10 4z" />
  </Icon>
);

/** An open hand: the user takes the mouse. */
export const IconHand = (p: P) => (
  <Icon {...p}>
    <path d="M7 10V5.25a1.25 1.25 0 0 1 2.5 0V9M9.5 8.75V4.25a1.25 1.25 0 0 1 2.5 0V9M12 9V5.5a1.25 1.25 0 0 1 2.5 0v6.25c0 3-1.9 5-4.75 5-2.15 0-3.4-.95-4.45-2.85l-1.7-3.05a1.2 1.2 0 0 1 2.05-1.25L7 11.25" />
  </Icon>
);

/** A die: another name at random. */
export const IconDice = (p: P) => (
  <Icon {...p}>
    <rect x="3.75" y="3.75" width="12.5" height="12.5" rx="3" />
    <circle cx="7.5" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="12.5" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconWrench = (p: P) => (
  <Icon {...p}>
    <path d="M16.6 6.1l-2.5 2.5-2.7-.7-.7-2.7 2.5-2.5a4.4 4.4 0 0 0-5.7 5.6l-4.4 4.4a1.9 1.9 0 0 0 2.7 2.7l4.4-4.4a4.4 4.4 0 0 0 6.4-4.9z" />
  </Icon>
);

export const IconPlay = (p: P) => (
  <Icon {...p}>
    <path d="M7 5.35v9.3c0 .8.85 1.25 1.5.85l7.25-4.65a1 1 0 0 0 0-1.7L8.5 4.5C7.85 4.1 7 4.55 7 5.35z" />
  </Icon>
);

/** Artifacts: two shapes cut out of paper, one on the other. */
export const IconArtifact = (p: P) => (
  <Icon {...p}>
    <path d="M7.75 12.75H5.5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h5.25a2 2 0 0 1 2 2v2.25" />
    <circle cx="12.5" cy="12.5" r="4" />
  </Icon>
);

/** A web page: a window with its bar. */
export const IconPage = (p: P) => (
  <Icon {...p}>
    <rect x="3.25" y="4" width="13.5" height="12" rx="2.6" />
    <path d="M3.5 7.75h13" />
    <circle cx="5.9" cy="5.9" r="0.8" fill="currentColor" stroke="none" />
  </Icon>
);

/** A drawing: a hill under the moon. */
export const IconDrawing = (p: P) => (
  <Icon {...p}>
    <rect x="3.75" y="3.75" width="12.5" height="12.5" rx="2.6" />
    <path d="m4 13.25 2.6-2.5c.7-.65 1.75-.65 2.4.05l1.4 1.5 1-.9c.7-.65 1.75-.6 2.4.1l2.2 2.25" />
    <circle cx="12.6" cy="7.4" r="1.15" fill="currentColor" stroke="none" />
  </Icon>
);

/** The width there is, from edge to edge. */
export const IconFit = (p: P) => (
  <Icon {...p}>
    <path d="M3.75 4.75v10.5M16.25 4.75v10.5M6.75 10h6.5" />
    <path d="M8.5 8 6.5 10l2 2M11.5 8l2 2-2 2" />
  </Icon>
);

export const IconTablet = (p: P) => (
  <Icon {...p}>
    <rect x="4.5" y="3.25" width="11" height="13.5" rx="2.4" />
    <circle cx="10" cy="14.1" r="0.85" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconPhone = (p: P) => (
  <Icon {...p}>
    <rect x="6" y="3.25" width="8" height="13.5" rx="2.2" />
    <circle cx="10" cy="14.1" r="0.85" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconExpand = (p: P) => (
  <Icon {...p}>
    <path d="M4 7.75V6a2 2 0 0 1 2-2h1.75M12.25 4H14a2 2 0 0 1 2 2v1.75M16 12.25V14a2 2 0 0 1-2 2h-1.75M7.75 16H6a2 2 0 0 1-2-2v-1.75" />
  </Icon>
);

export const IconShrink = (p: P) => (
  <Icon {...p}>
    <path d="M7.75 4v1.75a2 2 0 0 1-2 2H4M12.25 4v1.75a2 2 0 0 0 2 2H16M16 12.25h-1.75a2 2 0 0 0-2 2V16M7.75 16v-1.75a2 2 0 0 0-2-2H4" />
  </Icon>
);

/** File explorer: the folder held in its stand, as in the Windows app. */
export const IconExplorer = (p: P) => (
  <Icon {...p}>
    <path d="M3.25 6.25A2.25 2.25 0 0 1 5.5 4h2.1c.55 0 1.05.25 1.4.65l.85 1.1h4.65a2.25 2.25 0 0 1 2.25 2.25v5.75A2.25 2.25 0 0 1 14.5 16h-9a2.25 2.25 0 0 1-2.25-2.25v-7.5Z" />
    <path d="M6.75 16v-2a2 2 0 0 1 2-2h2.5a2 2 0 0 1 2 2v2" />
  </Icon>
);

export const IconContributor = (p: P) => (
  <Icon {...p}>
    <path d="M10 4.75a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5ZM6.75 14v-1a2.25 2.25 0 0 1 2.25-2.25h2a2.25 2.25 0 0 1 2.25 2.25v1" />
  </Icon>
);
