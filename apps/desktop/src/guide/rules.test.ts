// The agents of each tab do not get openform's words to the chat, so the rules of their
// work are skills, written from briefing.ts. This fails when the two differ.
import { expect, it } from "vitest";
import { BRAND_RULES, BRIEF_RULES, CODE_RULES, DESIGN_RULES } from "./briefing";

const SKILLS = {
  "brief-rules": BRIEF_RULES,
  "design-rules": DESIGN_RULES,
  "code-rules": CODE_RULES,
  "brand-rules": BRAND_RULES,
};

// Written again with: pnpm exec vitest run apps/desktop/src/guide/rules.test.ts -u
it.each(Object.entries(SKILLS))("the skill %s holds openform's words", async (name, text) => {
  await expect(`${text}\n`).toMatchFileSnapshot(`../../../../crates/tools/skills/${name}.md`);
});
