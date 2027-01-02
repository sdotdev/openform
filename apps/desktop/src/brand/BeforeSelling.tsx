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

const YOURS = {
  "Test it (EMC and RoHS)":
    "Have it tested for electromagnetic compatibility, and check that the parts meet RoHS. Keep the reports and a declaration of conformity.",
  "Then mark it UKCA or CE":
    "UKCA for Great Britain, CE for the EU and Northern Ireland, only after testing. openform does not draw them.",
  "Register for electrical waste": "Register for WEEE and put the crossed-out bin on it.",
  "Instructions and warnings": "Give them in the buyer's language.",
  "Your country's rules": "The safety check reads only your design, with UK and EU rules in mind.",
};

/** What the design runs into, read from its parts and words. Shown with or without branding. */
export function SafetyCheck({ project }: { project: Project }) {
  const found = safety(project);
  return (
    <section aria-label="Safety and legal check" className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
      <h3 className="font-medium">Safety and legal check</h3>
      <ul className="flex flex-col gap-2 text-sm">
        {found.map((f) => (
          <li key={f.title} className={f.level === "stop" ? "rounded-md border-2 border-status-clash p-2" : ""}>
            <details open={f.level === "stop"}>
              <summary className="cursor-pointer font-medium">
                {f.level === "stop" ? "Fix this first: " : ""}
                {f.title}
              </summary>
              <p className="text-muted-foreground">{f.why}</p>
            </details>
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
  const missing = Object.entries(ON_LABEL).filter(([key]) => !file[key as keyof typeof ON_LABEL]);
  return (
    <section aria-label="Before you sell" className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <h3 className="font-medium">Before you sell</h3>
      <p className="text-sm">
        {missing.length
          ? `Missing from the label: ${missing.map(([, what]) => what.toLowerCase()).join(", ")}.`
          : "The label has every line it needs."}
      </p>
      <ul aria-label="Yours to do" className="flex flex-col gap-1 text-sm">
        {Object.entries(YOURS).map(([title, text]) => (
          <li key={title}>
            <details>
              <summary className="cursor-pointer">{title}</summary>
              <p className="text-muted-foreground">{text}</p>
            </details>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        A short list for UK and EU electrical products. Not legal advice, and not checked by openform.
      </p>
      {ask && (
        <Button variant="outline" size="sm" className="self-start" onClick={ask}>
          I made one: tell the AI
        </Button>
      )}
    </section>
  );
}
