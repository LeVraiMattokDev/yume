// The background attribute changes before the sheet and message margins settle.
// Poll each frame so replacement transitions count, but looping indicators never block.
export async function waitForChatLayout(page, background) {
  await page.waitForFunction((background) => {
    const sheet = document.querySelector(`[data-chat-background="${background}"] .conversation-sheet`);
    return sheet && !sheet.getAnimations({ subtree: true }).some((animation) =>
      (animation.pending || animation.playState === "running") && Number.isFinite(animation.effect?.getComputedTiming().endTime)
    );
  }, background, { timeout: 5000 });
}
