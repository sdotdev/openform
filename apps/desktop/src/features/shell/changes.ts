// What changed in openform, newest first, in the words a user reads. Add an entry on top
// with each change a user would notice. The dialog shows the latest few (see `latest`).

export interface Change {
  /** Never reused: the newest one tells whether there is news to show. */
  id: string;
  day: string;
  major: boolean;
  title: string;
  points: string[];
}

export const CHANGES: Change[] = [
  {
    id: "prices-news-keys",
    day: "2 January",
    major: true,
    title: "Prices look for themselves, and this list",
    points: [
      "Opening Build, then Buy asks your agent for prices without a press. A found price shows on its line until you take it.",
      "What's new opens here in the app.",
      "The 3D view has more keys and mouse moves, and hand edits say when they are saved.",
      "Explain on a line of code answers in a box on that line.",
      "An agent you connected starts without asking.",
    ],
  },
  {
    id: "delegate",
    day: "2 January",
    major: true,
    title: "Changes you ask for now land",
    points: ["The chat agent hands building work to a team and checks that the design really changed."],
  },
  {
    id: "lan-preview",
    day: "2 January",
    major: true,
    title: "Try your app from your phone",
    points: ["Share the preview on your own network with a QR code. It starts fresh each time the app opens."],
  },
  {
    id: "providers",
    day: "2 January",
    major: false,
    title: "Gemini and Grok Build start",
    points: ["Your own installs can be signed in and used. openform's Codex chats stay out of ChatGPT's list."],
  },
  {
    id: "printing",
    day: "2 January",
    major: true,
    title: "Better 3D printing",
    points: ["Tall parts are split to fit, each part has its own print settings, and weight follows them."],
  },
  {
    id: "examples",
    day: "1 January",
    major: false,
    title: "Fixes to examples and the print bed",
    points: ["The desk arm opens with nothing wrong, and flat bases lie flat on the print bed."],
  },
  {
    id: "tutorials",
    day: "1 January",
    major: false,
    title: "Tutorials end in a finished product",
    points: ["Breadboarding is optional, and the Pico's holes and pins are right."],
  },
  {
    id: "car",
    day: "1 January",
    major: true,
    title: "A demo car you can drive",
    points: ["The car example is now a four-wheel kit."],
  },
];

/** About five major changes, or ten minor ones, or a mix: a major counts double. */
export function latest(changes: Change[] = CHANGES): Change[] {
  let room = 10;
  return changes.filter((change) => {
    room -= change.major ? 2 : 1;
    return room >= 0;
  });
}
