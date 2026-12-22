# Mobile, and app screens

Artifacts are seen on a phone as often as on a desktop. A phone page is not the desktop page stacked: decide again what comes first.

## Any page, at 360 to 430 px

- `<meta name="viewport" content="width=device-width, initial-scale=1">`. No width over the screen: check there is no sideways scroll.
- Margins 16 to 20 px. Display size about 13vw, 44 to 56 px, on two or three lines. Text 16 to 18 px.
- The main action within the first screen, or fixed at the bottom.
- Columns become an order. Move the summary, drop the ornament, shorten the menu to what is used.
- Big drawings: crop them, do not shrink them.
- Targets 44 by 44 px, 8 px between two. A text link inside a sentence is the only exception.
- Nothing only on hover.
- Notes in the margin become quiet paragraphs, tables become rows of two lines, wide charts turn or lose ticks.

## An app screen

- One screen, one job. The state of the world on top (large, readable at arm's length), the action under the thumb.
- Fill the height with `min-height: 100svh` and a grid `auto 1fr auto`: the middle stretches, the bottom stays down.
- Respect the edges: `viewport-fit=cover` and `padding-bottom: max(1.25rem, env(safe-area-inset-bottom))`.
- Do not draw a phone around it, nor a fake status bar with 9:41: the user is looking at a real screen. On a wide window let the main element take the width and lay out the rest, instead of leaving a narrow strip in a void.
- Use what a hand does: drag, swipe, long press. Each with a button or a key that does the same.
- `touch-action: pan-y` on something dragged sideways, `setPointerCapture`, `user-select: none` on it only.
- Tab bars have 3 to 5 places, each with a word. If there is one thing to do, there is no tab bar.
- Type: title 28 to 34 px, or far larger if it is the answer. Rows 48 to 60 px high. Secondary text 15 px.
- System habits: a sheet comes from the bottom, back is on the left, deleting asks for a gesture or gives an undo.

## Checking

Look at the phone picture first, it is the hardest. Then at 1280. In between, choose breakpoints where the layout breaks, not at device names: usually one around 700 px and one around 1000.
