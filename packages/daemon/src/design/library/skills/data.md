# Data: charts, tables, dashboards

## The question first

A dashboard answers one question, and the first line of the page is the answer in words: "O negative runs out on Saturday". The chart is its proof, the table its detail, the button what to do about it. If you cannot write that line, ask what decision the screen serves.

Not this: four tiles with a big number and a green percentage, a line chart, a donut. It answers nothing.

## Which form

- Compare amounts: horizontal bars, sorted, labels on the left. Nearly always the right one.
- Change over time: a line. An area only when zero matters.
- Part of a whole: one stacked bar, or a sentence. A donut only for two parts.
- Spread: dots on a line.
- One number: write it, with what it means. "41 units, 2.9 days".
- Many small series: the same little chart repeated, same scale.
- Position, plan, route: draw the thing itself.

## Drawing

- Bars start at zero, always. A line may not, if you say so.
- Direct labels at the end of the line or next to the bar. A legend is a last resort.
- Grey everything, then color what the headline talks about. One highlight.
- Show the threshold as a thin line with a word on it: "3, call donors".
- Few ticks (3 to 5), at round values. No frame, no vertical grid, light horizontal lines if values must be read.
- Labels at 13 px or more in the final size: an SVG with a `viewBox` shrinks on a phone and its text with it. Raise `font-size` in a media query, or place labels in HTML.
- Several series: 5 colors at most, different in lightness too, checked for color blindness.
- Keyboard and touch: what a hover tells must also be readable by focus or tap, or be written already.
- `role="img"` and an `aria-label` that says the finding.

Hand written SVG is enough for most charts and matches the page. With many points or real interaction, load d3 or uPlot from cdnjs, and remove the default look.

## Tables

- Numbers right aligned, `tabular-nums`, same precision in a column. Text left aligned. Headers aligned like their column.
- Units in the header, not in each cell.
- A light line between rows, or alternate grounds, not both. Rows of 36 to 44 px, 28 to 32 in a tool.
- What needs attention is written in words ("Late since 08:15"), with color on top.
- On a phone, a row becomes two lines. Do not make people scroll sideways.

## Numbers

Round to what matters: 2.9 days, 318 donors, €1.2 M. Consistent sample data: totals add up, weekends dip, one series has a gap. Trends say compared to what.
