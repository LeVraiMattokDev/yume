# Motion

Movement explains, or it goes. It says where something came from, what caused what, or it is the subject itself (smoke, a string, a drum).

## One idea

One moving thing per page, tied to the subject, beats twenty entrances. Spend the effort there: a wave that calms down when the piano is in tune, smoke that lies down as the reader scrolls into the storm.

To avoid: every section fading up on scroll, cards that lift, titles typed letter by letter, a parallax background, a marquee of logos, numbers counting up. They cost attention and say nothing.

## Figures

| What | Duration | Curve |
| --- | --- | --- |
| Hover, color | 0 to 120 ms | linear or ease |
| Press | 80 to 100 ms | ease-out |
| Menu, tooltip in | 140 to 200 ms | `cubic-bezier(0.2, 0.7, 0.2, 1)` |
| Panel, page part | 240 to 350 ms | same |
| Out | two thirds of in | ease-in |
| Opening moment of the page | up to 1 s, once | same |

- Things that enter slow down, things that leave speed up. Linear only for what turns or scrolls forever.
- Distances are short: 8 to 16 px for a menu, not 60.
- A small overshoot, `cubic-bezier(0.3, 1.4, 0.5, 1)`, for toys and games only.
- Stagger 20 to 40 ms between items, 300 ms in total at most.
- Follow the hand directly: what is dragged has no transition.

## In code

- Animate `transform`, `opacity`, `translate`, `rotate`, `scale`. Animating width, top or a filter stutters on a phone.
- A drawing that depends on a value: recompute an SVG path in `requestAnimationFrame`, and ease the value toward its target: `force += (wanted - force) * 0.05`.
- Stop the loop when nothing changes or when the element is out of sight.
- The page must be complete without the animation: never start from `opacity: 0` and wait for a script to show the content.

## Reduced motion

Always. The simplest way is to add motion only for those who accept it:

```css
@media (prefers-reduced-motion: no-preference) {
  .menu { animation: open 0.18s cubic-bezier(0.2, 0.7, 0.2, 1); }
}
```

In a script: `matchMedia("(prefers-reduced-motion: reduce)").matches`, then draw the final state once. Keep color changes, remove travel. Sound only after a click, with a visible way to stop it.
