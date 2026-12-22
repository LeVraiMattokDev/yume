# Typography

Type is most of what people see. Choose it for what it says, then set it with contrast.

## Choosing

Ask what lettering the subject already uses: road signs, sheet music, timetables, sports shirts, chemist's labels, title cards. Start from there. Fonts load from Google Fonts only (`fonts.googleapis.com`), `display=swap`, two families at most, with only the axes you use.

Families worth knowing, and what they say:
- **Bodoni Moda**: music engraving, luxury, opera. Needs size. Pair with **Instrument Sans**.
- **Source Serif 4** (optical sizes): serious reading. Alone, light at 100 px and regular at 19 px, it is enough for a whole article.
- **Newsreader** or **Literata**: news and books, calmer.
- **Young Serif**, **Gloock**: one heavy, warm voice for few words. Pair with **Figtree** or **Public Sans**.
- **Shrikhand**, **Bagel Fat One**, **Chango**: painted signs, fairs, candy. Titles only. Pair with **Familjen Grotesk** or **Grandstander**.
- **Overpass**, **B612**, **Barlow Semi Condensed**: roads, cockpits, stations. For anything that travels.
- **Sofia Sans Semi Condensed**, **IBM Plex Sans Condensed**, **Archivo Narrow**: dense tools and tables.
- **Hanken Grotesk**, **Schibsted Grotesk**, **Onest**: neutral with a little character, for products.
- **Atkinson Hyperlegible Next**: read outside, in a hurry, by tired eyes.
- **Anybody**, **Big Shoulders**, **Unbounded**: width or weight as the picture itself.
- **Courier Prime**, **JetBrains Mono**: only when the subject is a script, a terminal or code.

One family is often the better answer: play size, weight and width instead of adding a second voice.

## Setting

- Scale: few sizes, big jumps. For a page: 15 or 16, 18, 24, 40, 88 px and more. For a tool: 13, 15, 17, 24. Neighbors less than 1.2 apart look like a mistake.
- Line height falls as size grows: text 1.5 to 1.65, subtitles 1.2 to 1.3, titles from 40 px 1.0 to 1.1, from 90 px 0.85 to 0.98.
- Tracking: titles over 40 px from -0.015em to -0.045em, text 0. Capitals need +0.04em or more, so keep them for things that are really capitals (IATA codes, units, signs).
- Measure: 55 to 72 characters for reading (`max-width: 62ch`), 35 to 45 for a side note.
- `text-wrap: balance` on titles, `pretty` on paragraphs. `font-variant-numeric: tabular-nums` where numbers change or stack. `&nbsp;` between a number and its unit.
- Real characters: “ ” ’ … × − °, not their keyboard versions.
- A high contrast face (Bodoni, Playfair) loses its thin strokes under 50 px: lower its optical size, `font-variation-settings: "opsz" 20`.
- Body text 16 px at least, 13 px is the floor for anything, and never under 4.5:1.

## Hierarchy

Change two things at once, never one by a little. Size and weight, or size and color.

Before: title 32 px bold, subtitle 24 px semibold, text 16 px, all the same dark grey.
After: title 104 px at weight 400 and -0.03em, subtitle 21 px in the secondary ink, text 17 px. Three voices, one glance.

Left aligned text by default. Center only a line or two, on a page that is centered for a reason.
