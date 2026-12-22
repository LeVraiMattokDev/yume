# Components and states

A static picture is half of the work. What makes a page feel made is what happens on the way.

## Every control has

- **Rest**: it looks like what it does. A button is a verb, a link goes somewhere.
- **Hover**: a change of ground or of ink, immediate (0 to 120 ms). Not a lift, not a shadow, not on things that cannot be clicked.
- **Focus**: `:focus-visible { outline: 3px solid; outline-offset: 2px }` in a color with 3:1 against what is around, so another one on dark areas. Never `outline: none` alone.
- **Active**: 1 or 2 px down, or darker. It proves the click was received.
- **Busy**: the label changes ("Holding your berth"), the width does not, a second click does nothing.
- **Disabled**: rare. Better to let people click, and say what is missing.
- **Selected**: more than a tint. Full color, weight, or a mark.

## Every list, panel or form has

- **Empty**: says what will be there and offers the first step. "Star the bands you want to catch, they are listed here."
- **No result**: repeats what was searched, offers the way back.
- **Loading**: keeps the shape of what comes. Under 300 ms show nothing.
- **Error**: next to its cause, in words, with the way out. Never only a red border.
- **A lot**: 200 rows, a 60 character name, a number with 7 digits.
- **Undo**, rather than "Are you sure?".

Build at least the states of the main task, and make them reachable: a page that is a prototype must react to its main action.

## Forms

- The label stays above the field, always visible. The placeholder is only an example.
- Fields 44 to 48 px high, border at 3:1, text 16 px or more (iOS zooms below that).
- Check after the first submit, then live. Say what to do: "The first half is enough, like BS6."
- One column. Two only for things that are read together (first and last name).
- Right types: `type="email"`, `inputmode="numeric"`, `autocomplete="given-name"`.
- The button says the result: "Pay €83.50", not "Submit".

## Under the skin

- Real elements: `button`, `a`, `label` with `input`, `fieldset`, `dialog`, `details`. A `div` with a click handler has no keyboard.
- Custom looking radio or checkbox: keep the real input over it at `opacity: 0`, style the parent with `:has(:checked)` and `:has(:focus-visible)`.
- Something that changes by itself: `role="status"`, or `role="alert"` for an error.
- Icons: inline SVG, one stroke width, one corner style, `aria-hidden` next to a word, `aria-label` on a button without one. No icon is better than a vague icon.
- Put what people type back with `textContent`, never `innerHTML`.
- Storage does not exist in this frame: `localStorage` and cookies throw. Keep the state in variables.

## Buttons

One main action per view, in full color. The others are outlines or plain text. Two filled buttons side by side means nobody chose. Height 36 to 40 in a tool, 48 to 56 on a page, horizontal padding about half the height.
