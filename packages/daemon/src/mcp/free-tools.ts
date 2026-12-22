/** Tools of Yume that only read or write in Yume itself: no agent has to ask before using them. */
export const FREE_TOOLS = ["create_artifact", "update_artifact", "read_artifact", "chat_ui_guide", "design_skill", "design_example", "look_at_artifact"];

/** The same, as Claude Code names them. */
export const CLAUDE_FREE_TOOLS = FREE_TOOLS.map((name) => `mcp__yume__${name}`);
