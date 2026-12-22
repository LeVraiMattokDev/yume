# Layout

## Start from what matters

Rank the content: 1 thing first, 2 or 3 second, the rest third. Give the first at least four times the area or the size of the second. If everything has the same box, nothing was decided.

The first screen is an argument, not an introduction. It holds the subject's most characteristic thing: the answer, the object, the tool itself, a sentence nobody else could write. A visitor should be able to do or learn something without scrolling.

## Compositions, instead of title plus three cards

- **The chart is the screen**: the data draws the page (a tide curve that is the surface of the sea).
- **Out of the frame**: one shape much larger than the window, cropped by its edge.
- **Off center**: a wide column and a narrow one, 7/5 or 8/4. Leave the empty side empty.
- **Table instead of cards**: name on the left, detail, figure on the right, a line between. Prices, programs, services, team.
- **Sentence with a proof**: a headline that states the finding, and under it the drawing that shows it.
- **Fixed companion**: a picture or a summary that stays while the text goes by, and answers to it.
- **Split by job**: list, preview, timeline. Tools have panes, not sections.
- **Bands of flat color**, each with a different inner structure.

Two neighboring sections never have the same structure. If you repeat "title, text, three columns", cut one.

## Space

- One base, 4 or 8 px, and few steps: 4, 8, 12, 20, 32, 56, 96, 144.
- Space inside a group is smaller than space between groups, by at least half. That alone replaces most borders and boxes.
- Same space above and below every section makes a page monotone: 112 before a new subject, 40 inside one.
- Tools are dense on purpose: rows of 28 to 36 px, 8 to 12 px gutters, no empty margins around the work.

## Alignment

Pick two or three vertical lines and hang everything on them. Before finishing, follow each left edge down the page: a 6 px difference is a mistake, a 200 px one is a decision. Pull large type left by 0.03 to 0.05em so that its stem, not its box, sits on the line.

## Boxes

A card is for something that can be moved, opened or chosen on its own. Text does not need one. Try in this order: space, alignment, a line, a change of ground, and last a box. Never a box in a box. Radii say something: 2 to 4 px is an instrument, 12 to 16 is friendly, a full pill is a toy or a tag. Choose one family.

## In code

- Grid for the page, flex for a row. `minmax(0, 1fr)` so that long words cannot push a column.
- `clamp(3.25rem, 9vw, 8.75rem)` for display sizes and section space, rem for the rest.
- `100svh`, not `100vh`, for something as tall as the screen on a phone.
- Reserve the room of what changes (`min-height` in lines, `min-width`), so nothing jumps.
- Never a fixed width over 320 px without `max-width: 100%`.
- Wide screens: cap the text, not the page. A full color band runs edge to edge while its content keeps its lines.
