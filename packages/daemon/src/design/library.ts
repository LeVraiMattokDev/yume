import { readFileSync } from "node:fs";

/** The bundle carries the folder next to it (`scripts/bundle.mjs`), so the path is the same from there. */
const read = (path: string) => readFileSync(new URL(`./library/${path}`, import.meta.url), "utf8");

export const SKILLS = {
  start: "first, always: understand the subject, take a position, plan, build, look, remove one thing",
  typography: "choosing typefaces that say something (with pairs from Google Fonts), sizes, spacing, hierarchy",
  color: "a palette taken from the subject, roles, proportions, contrast figures",
  layout: "compositions other than a title and three cards, space, alignment, when a box is needed",
  components: "buttons, forms, lists: every state, focus, errors, empty screens",
  motion: "what deserves to move, durations and curves, reduced motion",
  writing: "titles, labels, errors, and what never to invent",
  data: "charts, tables and dashboards that answer a question",
  mobile: "pages on a phone, app screens, targets, safe areas",
} as const;
export type SkillName = keyof typeof SKILLS;
export const SKILL_NAMES = Object.keys(SKILLS) as [SkillName, ...SkillName[]];

interface Example {
  what: string;
  teaches: string;
  /** Why it works, for whoever reads its source. */
  notes: string[];
}

export const EXAMPLES = {
  tuner: {
    what: "Site of a piano tuner",
    teaches: "a landing page whose first screen does what the craft does; prices as a table",
    notes: [
      "The first screen is not about the subject, it is the subject: turn the pin, the strings stop beating and the headline follows. It would make no sense for a plumber.",
      "Colors are materials: the felt of the action, the red strip behind the keys, ivory, ebony.",
      "Bodoni Moda comes from music engraving. It is huge in the title, and gets a smaller optical size in the subtitles, where its thin strokes would vanish.",
      "Prices are rows with a figure on the right. Each line says what is included, in the voice of one person.",
      "The form has an answer for every case: nothing typed, a wrong postcode, a day, too far.",
    ],
  },
  tide: {
    what: "Screen of an app for sea swimmers",
    teaches: "an app screen with one job, where the chart is the screen; a gesture with its keyboard equivalent",
    notes: [
      "The largest thing is the decision, in words. The figures come after, for those who want to check.",
      "The tide curve is the surface of the sea, and the sea holds the rest of the screen: no card, no panel.",
      "Atkinson Hyperlegible, large targets and strong contrast, because it is read outside with wet hands.",
      "Orange means one thing: go. It marks the good hours, the moment and the button.",
      "Dragging changes the time, arrows too (role=slider), and a way back to now appears only when it is of use.",
    ],
  },
  beaufort: {
    what: "Illustrated article about the wind scale",
    teaches: "long reading: one family with optical sizes, side notes, a drawing that answers to the scroll",
    notes: [
      "The title is a quote from the subject, and the drawing next to it says the same thing.",
      "One type family does everything, from the huge light title to the notes.",
      "The text column is off center and the empty side stays empty, except for notes that sit next to their paragraph.",
      "One movement for the whole page: the smoke lies down as the reader goes up the scale. With reduced motion it is redrawn at each step, still.",
      "On a phone the chimney takes the top and stays, the notes become quiet paragraphs.",
    ],
  },
  stock: {
    what: "Dashboard of a blood bank",
    teaches: "a dashboard that answers a question: finding, proof, detail, action; a table that folds on a phone",
    notes: [
      "The first line is the answer. No tiles, no percentages in green.",
      "Everything is grey except what the headline talks about, and the threshold is named on the chart.",
      "The yellow of the side is plasma, the red is red cells: colors people of this job already read.",
      "The chart is made of radio buttons: click, tap and arrows all choose a group, and the panel follows.",
      "The action names its effect (how many people get a text), then offers an undo instead of a question before.",
    ],
  },
  subtitles: {
    what: "Subtitle editor",
    teaches: "a dense professional tool: panes, tight rows, keyboard, problems shown in place",
    notes: [
      "A neutral grey room, because nothing may tint the picture. The one color, yellow, is the one of subtitles, and it means selected everywhere: list, timeline, screen.",
      "A semi condensed face with tabular figures: more characters per line without shrinking the text.",
      "Density is a service: small buttons, 1 px lines, no margins around the panes. On a phone the same controls grow.",
      "Orange and red are kept for real problems, always with words that say how much and what to do.",
      "The search has an empty result with a way back.",
    ],
  },
  sleeper: {
    what: "Booking a berth in a night train",
    teaches: "a purchase: choosing on a plan, a summary that fills up, errors after the first try, a sold out option",
    notes: [
      "The header is the night itself, one flat band per hour from dusk to dawn, on the real times of the stops. The alarm chosen in the form shows up on it.",
      "Overpass comes from road signs. The blue and yellow come from the sleeping cars.",
      "Berths are drawn where they are, one above the other: the plan replaces a list of options and its explanations.",
      "The button carries the amount. While it works, its words change and its size does not.",
      "Errors come after the first try, under their field, and go as soon as they are fixed.",
    ],
  },
  oompah: {
    what: "Poster and program of a street brass festival",
    teaches: "a poster: scale, overprint, a shape out of the frame, two inks making a third; a program as big rows",
    notes: [
      "One idea: the bell of a tuba comes out of the frame, the word comes out of the bell.",
      "multiply prints the blue over the red and the yellow like a riso machine: depth without a shadow.",
      "Shrikhand comes from painted signs. It only has the shouted words, a plain grotesque does the rest.",
      "The beat (one large circle, then two small answers) is an oom and two pahs. It goes with reduced motion.",
      "Each section is a flat block of one of the inks, with a structure of its own.",
    ],
  },
  socks: {
    what: "Small game",
    teaches: "play: a rule understood at once, feedback, a start, an end, a next try; drawings made of a few shapes",
    notes: [
      "The interface is the machine: the time left is the seal of the door, no bar and no countdown.",
      "The surroundings stay pink and white, so that the socks bring the colors.",
      "One sock shape and a few patterns in code make hundreds of socks, each with a name for screen readers.",
      "The rule fits in a sentence, the penalty too. The end screen gives a hint that helps to do better.",
      "Two rounded faces with a real personality, big enough to be drawn rather than read.",
    ],
  },
} as const satisfies Record<string, Example>;
export type ExampleName = keyof typeof EXAMPLES;
export const EXAMPLE_NAMES = Object.keys(EXAMPLES) as [ExampleName, ...ExampleName[]];

export const readSkill = (name: SkillName) => read(`skills/${name}.md`);
export const readExample = (name: ExampleName) => read(`examples/${name}.html`);

export function skillIndex(): string {
  return [
    "Yume's design guide. Order of work:",
    '1. Read "start", then the two or three skills the request needs most.',
    "2. design_example without a name, then one or two examples. Learn how they decide: never copy their layout, colors, typefaces or words.",
    '3. create_artifact with template "design". Its answer lists what the source already shows.',
    "4. look_at_artifact, at both widths. Judge the picture, fix with update_artifact, look again.",
    "",
    ...SKILL_NAMES.map((name) => `- ${name}: ${SKILLS[name]}`),
  ].join("\n");
}

export function exampleIndex(): string {
  return [
    "Complete pages made with the design guide. They are lessons, not templates: a page that looks like one of them has failed. Read the one that teaches what you need.",
    "",
    ...EXAMPLE_NAMES.map((name) => `- ${name}: ${EXAMPLES[name].what}. Teaches ${EXAMPLES[name].teaches}`),
  ].join("\n");
}

export function exampleNotes(name: ExampleName): string {
  const { what, notes } = EXAMPLES[name];
  return [
    `${what}. Why it works:`,
    ...notes.map((note) => `- ${note}`),
    "",
    "Take the way of deciding, not the result: another subject calls for other colors, other type and another first screen.",
  ].join("\n");
}
