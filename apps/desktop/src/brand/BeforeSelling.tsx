// What to see to before selling one. openform can tell only what the label holds.
// The rest is the person's to do, and openform says so rather than judging it.

import type { BrandFile, Project } from "@openform/contracts";
import { Button } from "@openform/ui";
import { safety } from "./safety";

const ON_LABEL = {
  maker: "Your name or trade name",
  address: "Your postal address",
  contact: "Your email address or website",
  model: "A model or batch number",
  rating: "The electrical rating",
} as const;

const YOURS = [
  "Have it tested for electromagnetic compatibility (EMC), and check that the parts meet RoHS. Keep the reports and a declaration of conformity.",
  "Put the UKCA mark (Great Britain) or CE mark (EU and Northern Ireland) on it only after that. openform does not draw them.",
  "Register for electrical waste (WEEE) and put the crossed-out bin on it.",
  "Give instructions and warnings in the buyer's language.",
  "Check the rules for your country: the safety check above reads only your design, with UK and EU rules in mind.",
];

/** What the design runs into, read from its parts and words. Shown with or without branding. */
export function SafetyCheck({ project }: { project: Project }) {
  const found = safety(project);
  return (
    <section aria-label="Safety and legal check" className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
      <h3 className="font-medium">Safety and legal check</h3>
      <ul className="flex flex-col gap-2 text-sm">
        {found.map((f) => (
          <li key={f.title} className={f.level === "stop" ? "rounded-md border-2 border-status-clash p-2" : ""}>
            <p className="font-medium">
              {f.level === "stop" ? "Fix this first: " : ""}
              {f.title}
            </p>
            <p className="text-muted-foreground">{f.why}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {found.length ? "Read from the design only. " : "Nothing found in the parts and words of the design. "}
        It cannot pass a product as safe or legal: that takes tests of the real thing.
      </p>
    </section>
  );
}

export function BeforeSelling({ file, ask }: { file: BrandFile; ask?: () => void }) {
  return (
    <section aria-label="Before you sell" className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <h3 className="font-medium">Before you sell</h3>
      <ul aria-label="On the label" className="flex flex-col gap-1 text-sm">
        {Object.entries(ON_LABEL).map(([key, what]) => (
          <li key={key}>
            <span className={file[key as keyof typeof ON_LABEL] ? "" : "text-muted-foreground"}>
              {what}: {file[key as keyof typeof ON_LABEL] ? "on the label" : "missing, add it under Change"}
            </span>
          </li>
        ))}
      </ul>
      <ul aria-label="Yours to do" className="flex list-disc flex-col gap-1 pl-5 text-sm">
        {YOURS.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        A short list for a small electrical product in the UK or EU, not legal advice. openform has not checked your
        product against any law.
      </p>
      {ask && (
        <Button variant="outline" className="self-start" onClick={ask}>
          I made one: tell the AI what happened
        </Button>
      )}
    </section>
  );
}
