// Apart from the schemas, which only the daemon needs: the app does not load them for a number.

export const PROTOCOL_VERSION = 1;

/** Yume-specific WebSocket close codes. */
export const CloseCodes = {
  unauthorized: 4401,
  authTimeout: 4408,
  protocolMismatch: 4426,
} as const;

/** Longest message an agent is sent, in characters. */
export const MAX_MESSAGE = 200_000;

/** Longest text to search for. */
export const SEARCH_MAX = 200;

/** Longest name and text of a saved prompt. */
export const PROMPT_NAME_MAX = 60;
export const PROMPT_TEXT_MAX = 50_000;
