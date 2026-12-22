# Color

## Where it comes from

Take the palette from the subject, not from a mood. Name three materials it is made of and sample them: billiard felt, railway enamel, straw plasma, wet slate, tomato tin, tennis clay, blueprint, bus seat. A color with an origin is harder to confuse with another page, and easier to justify.

Give each value a role and stop at six:
- `ground`: what covers most of the screen
- `ink`: text. A very dark version of one of the colors, not #000
- `ink-soft`: secondary text, still 4.5:1 on the ground
- `act`: buttons, selection, what can be done now
- `signal`: errors, shortage. Not the same as `act`, or an error looks like a button
- `rule`: lines and quiet surfaces

## Proportions

Decide who is in charge. Three ways that work:
- **One color floods** (60% and more): the ground itself is green, blue, yellow. Brave, memorable, cheap. Text sits directly on it.
- **Neutral room, one voice**: greys with no tint, and a single color that always means the same thing.
- **Flat blocks**: two or three strong areas side by side, each with its own job. No tints of tints.

Weak: a white page with a 5% accent on buttons, icons and links. Everything is equally timid.

A neutral has a temperature: lean it slightly toward the main color (#eff3ed next to a green, #f1f0f4 next to a blue). Warm cream is not the default neutral: use it when there is paper, bread or linen in the subject.

## Contrast, in figures

- text under 24 px (or under 19 px bold): 4.5:1
- larger text, icons that carry meaning, borders of fields, focus outline: 3:1
- placeholder text counts as text; disabled controls do not, but must still be guessed

White holds on #17356b (12:1), #a33d28 (6.4:1), #1f7a5a (5.3:1). It does not on #f2452f (3.7:1), #ff7a3d (2.6:1) or any yellow: put dark ink there, it looks better anyway. Mid greys fail even on white: #8a8a8a is 3.4:1 there.

Never say something with color alone: add a word, a shape or a position. One man in twelve does not separate your red from your green.

## Dark

Only when the subject is dark: a cinema, a sky chart, a cockpit at night. Then the ground has a hue (#101c30, #1c1512) and text is not pure white (#e9edf5). Raise surfaces by making them lighter, not with shadows. Lower the saturation of large areas.

## Gradients, shadows, transparency

- Prefer flat color, or steps: fourteen flat bands from dusk to dawn say more than a gradient.
- A gradient is right when the thing itself is one: a scale, a sky, depth of water.
- One light source, one shadow style, and only for what really floats (a menu, a dialog). Tint it with the ink: `0 8px 24px rgb(18 28 51 / 0.18)`.
- `mix-blend-mode: multiply` gives real overprint: two inks make a third color for free.
