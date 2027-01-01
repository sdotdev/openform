// The agents of each tab do not get openform's words to the chat, so the rules of their
// work are skills, written from those words. This fails when the two differ.
import { expect, it } from "vitest";
import { BRIEFING } from "./briefing";

const between = (from: string, to: string) => {
  const a = BRIEFING.indexOf(from);
  const b = BRIEFING.indexOf(to, a);
  expect(a >= 0 && b > a, `${from} ... ${to}`).toBe(true);
  return BRIEFING.slice(a, b).trim();
};

const SKILLS = {
  "brief-rules": () => between("4. The brief.", "What someone who means to sell"),
  "design-rules": () =>
    [
      between("2. A design.", "3. Wiring as a script"),
      between("Rules for a design:", "6. A build."),
      between("Check it as a mechanic would.", "openform may also give you tools"),
      between("openform may also give you tools", "Apart from those short lines"),
    ].join("\n\n"),
  "code-rules": () => between("6. A build.", "Known parts, each with its id"),
};

// Written again with: pnpm exec vitest run apps/desktop/src/guide/rules.test.ts -u
it.each(Object.entries(SKILLS))("the skill %s holds openform's words", async (name, text) => {
  await expect(`${text()}\n`).toMatchFileSnapshot(`../../../../crates/tools/skills/${name}.md`);
});
