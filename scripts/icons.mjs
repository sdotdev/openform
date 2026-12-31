// Points `lucide-react` imports at openform's Kubai icons. Run it after adding a registry component.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "apps/*.tsx", "apps/*.ts", "packages/*.tsx", "packages/*.ts"], {
  encoding: "utf8",
}).split("\n");
// Lucide names that openform calls something else.
const renamed = { House: "Home", Trash2: "Trash", Undo2: "Undo", MousePointer2: "MousePointer" };

for (const file of files.filter(Boolean)) {
  const was = readFileSync(file, "utf8");
  const to = file.startsWith("packages/ui/src/components/") ? "../icons" : "@openform/ui/icons";
  const now = was.replace(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+"lucide-react";/g, (_, type = "", names) => {
    const own = names
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean)
      .map((n) => {
        const [name, , as] = n.replace(/^type /, "").split(" ");
        const plain = name.replace(/Icon$/, "").replace(/^Lucide$/, "");
        const ours = name === "LucideIcon" ? "type Icon" : (renamed[plain] ?? plain);
        const local = as ?? name;
        return ours === local ? ours : `${ours} as ${local}`;
      });
    return `import ${type}{ ${own.join(", ")} } from "${to}";`;
  });
  if (now !== was) writeFileSync(file, now);
}
