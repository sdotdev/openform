// A check of the design against the rules that it can be checked against, read from
// what the project holds: its parts, their pins and its words. It finds what applies
// and what is missing. It cannot pass a product: that takes tests of the real thing.

import type { Project } from "@openform/contracts";
import { printable } from "../cad/fit";

export interface Finding {
  /** `stop`: something is missing or unsafe as drawn. `rule`: a law applies, with work to do. */
  level: "stop" | "rule";
  title: string;
  why: string;
}

const NEVER_MAINS = /\b(?:mains|(?:110|115|120|220|230|240)\s?v(?:olts?|ac)?\b|wall (?:socket|outlet|plug))/i;

export function safety(project: Project): Finding[] {
  const names = project.parts.map((p) => p.name);
  const words = [
    project.manifest.name,
    project.brief,
    ...(project.dossier ? [project.dossier.summary, ...project.dossier.constraints] : []),
    ...project.requirements.map((r) => r.text),
    ...names,
  ].join("\n");
  const has = (what: RegExp) => names.some((n) => what.test(n));
  const says = (what: RegExp) => what.test(words);
  const most = Math.max(
    0,
    ...project.parts.flatMap((p) => p.pins.map((pin) => (pin.volts.state === "known" ? pin.volts.number : 0))),
  );
  const printed = project.parts.some((p) => printable(project, p.id));
  const found: Finding[] = [];
  const add = (level: Finding["level"], title: string, why: string) => found.push({ level, title, why });

  if (most >= 50 || says(NEVER_MAINS))
    add(
      "stop",
      "Mains or high voltage",
      "This can kill. Do not build or sell it as drawn: use a bought, certified plug-in adapter and keep your own circuit at low voltage, or have a qualified engineer design and test it. The Electrical Equipment (Safety) Regulations and the Low Voltage Directive apply from 50 V AC or 75 V DC.",
    );
  const lithium = has(/li-?po\b|li-?ion|lithium|18650|21700|14500/i);
  // A cell needs both: something that cuts it off, and something that charges it.
  const guarded = has(
    /\bbms\b|protected|protection (?:board|circuit|module|pcb)|(?:battery|cell) protection|power ?bank/i,
  );
  const charged = has(/\bcharg(?:er|ing)\b|tp4056|power ?bank/i);
  if (lithium && !(guarded && charged))
    add(
      "stop",
      "Lithium cell with no protection or charger",
      "A bare cell can catch fire. Add a cell with a protection circuit and a charger made for it, and a fuse.",
    );
  if (lithium)
    add(
      "rule",
      "Lithium battery",
      "Buy cells with a UN 38.3 test summary, which carriers ask for before they ship them. Battery waste rules and marks apply to what you sell.",
    );
  if (has(/coin cell|button (?:cell|battery)|\bcr ?20\d\d|\bcr1220|\blr44/i))
    add(
      "stop",
      "Button or coin cell",
      "Swallowed, it burns through a child within hours. Its door must need a tool or a screw to open, and the warning goes on the pack.",
    );
  if (says(/\bheat(?:er|ing)|peltier|nichrome|hot ?end|heating pad/i) && !has(/thermal (?:fuse|cut)|thermostat/i))
    add(
      "stop",
      "Heating with no thermal cut-off",
      "Software can hang with the heat on. Add a thermal fuse or thermostat that breaks the circuit by itself.",
    );
  const radio = project.parts.some((p) =>
    /esp32|esp8266|pico w|nrf\d|bluetooth|wi-?fi|\bradio\b|lora|zigbee/i.test(`${p.name} ${p.twin_model ?? ""}`),
  );
  if (radio)
    add(
      "rule",
      "It has a radio",
      "Radio rules apply (UK Radio Equipment Regulations, EU RED). Use a module that is already certified and keep its antenna as made. In the UK the PSTI Act also bans default passwords and asks for a way to report faults and a stated time for updates.",
    );
  if (says(/\b(?:toy|child|children|kids?|baby|toddler)\b/i))
    add(
      "rule",
      "Meant for children",
      "Toy safety rules apply, with tests for small parts, sharp edges, cords and batteries. Anything that fits in a child's mouth may not be in a toy for under 3s.",
    );
  if (has(/magnet/i))
    add("rule", "Magnets", "Two swallowed magnets can injure badly. Fix them so that they cannot come out.");
  if (project.parts.some((p) => p.actuator) || has(/motor|servo|stepper/i))
    add(
      "rule",
      "Moving parts",
      "Look for places that trap a finger or hair, and check that a stalled motor does not get hot.",
    );
  if (printed)
    add(
      "rule",
      "Printed parts",
      "Printed plastic burns, and PLA goes soft near 55 °C. Do not let it hold mains, and use PETG or ASA where it gets warm.",
    );
  if (project.parts.some((p) => p.pins.length))
    add(
      "rule",
      "Electronics for sale",
      "Electromagnetic compatibility (EMC) and RoHS apply, with a declaration of conformity and a WEEE registration.",
    );
  // What is unsafe comes first.
  return found.sort((a, b) => Number(b.level === "stop") - Number(a.level === "stop"));
}
