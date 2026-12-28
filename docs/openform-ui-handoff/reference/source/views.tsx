// The other faces of a project: the circuit, and everything that was made.
import React, { useState } from "react";
import AIFileTree from "./kokonutui/ai-file-tree";

export function Circuit({ keys, pressed, press }: any) {
  const [hover, setHover] = useState<number | null>(null);
  const on = hover ?? pressed;
  const pins = ["2", "3", "4", "5", "6", "7"];
  return (
    <div className="grid-bg flex h-full flex-col items-center justify-center p-6">
      <svg viewBox="0 0 720 460" className="w-full max-w-[760px]" role="img" aria-label="Wiring diagram: six keys and a knob connected to a Pro Micro board">
        <rect x="300" y="40" width="160" height="340" rx="14" fill="var(--card)" stroke="var(--line)" />
        <text x="380" y="68" textAnchor="middle" fontSize="14" fontWeight="600" fill="var(--fg)">Pro Micro</text>
        {pins.map((p, i) => {
          const y = 110 + i * 44, hot = on === i;
          return (
            <g key={p} className="cursor-pointer" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => press(i)}>
              <path d={`M150 ${y}H300`} stroke={hot ? "#f2914a" : "var(--muted)"} strokeWidth={hot ? 2.5 : 1.4} fill="none" className={hot ? "flow" : ""} />
              <path d={`M60 ${y}H90V420`} stroke="var(--muted)" strokeWidth="1" fill="none" opacity=".45" />
              <rect x="90" y={y - 16} width="60" height="32" rx="8" fill={hot ? "rgb(242 145 74 / .16)" : "var(--card)"} stroke={hot ? "#f2914a" : "var(--line)"} />
              <text x="120" y={y + 4} textAnchor="middle" fontSize="12" fill="var(--fg)">Key {i + 1}</text>
              <circle cx="300" cy={y} r="4" fill={hot ? "#f2914a" : "var(--bg)"} stroke="var(--muted)" />
              <text x="312" y={y + 4} fontSize="12" fill={hot ? "#f2914a" : "var(--muted)"}>pin {p}</text>
            </g>
          );
        })}
        {[["8", 140, "turn"], ["9", 184, "turn"], ["10", 228, "press"]].map(([p, y, l]: any) => (
          <g key={p}>
            <path d={`M460 ${y}H580`} stroke="var(--muted)" strokeWidth="1.4" fill="none" />
            <circle cx="460" cy={y} r="4" fill="var(--bg)" stroke="var(--muted)" />
            <text x="448" y={y + 4} textAnchor="end" fontSize="12" fill="var(--muted)">pin {p}</text>
            <text x="520" y={y - 7} textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text>
          </g>
        ))}
        <circle cx="622" cy="184" r="46" fill="var(--card)" stroke="var(--line)" /><line x1="622" y1="184" x2="622" y2="148" stroke="#f2914a" strokeWidth="3" strokeLinecap="round" />
        <text x="622" y="254" textAnchor="middle" fontSize="12" fill="var(--fg)">Volume knob</text>
        <path d="M60 420H622V268M380 380V420" stroke="var(--muted)" strokeWidth="1" fill="none" opacity=".45" />
        <text x="392" y="412" fontSize="11" fill="var(--muted)">ground</text>
      </svg>
      <p className="mt-2 text-[13px] text-muted">{on === null ? "Hover or click a key to follow its wire." : `Key ${on + 1} goes to pin ${pins[on]} and sends ${keys[on][0]}.`}</p>
    </div>
  );
}

const FILES: any[] = [
  ["brief.md", 9, "# Macropad for Windows\n\n- 6 keys in two rows of three\n- One volume knob\n- USB to Windows\n- Shortcuts changed in openform"],
  ["3D/case.step", 214, "The case as CAD. Open the 3D tab to look at it."],
  ["3D/case.stl", 388, "The case, ready for a 3D printer."],
  ["circuit/wiring.json", 31, "Six keys on pins 2 to 7.\nKnob on pins 8, 9 and 10."],
  ["code/macropad.ino", 42, ""],
  ["code/shortcuts.json", 8, ""],
];

export function Files({ keys }: any) {
  const [sel, setSel] = useState("code/macropad.ino");
  const ino = `#include <Keyboard.h>\n\nconst int KEYS[] = {2, 3, 4, 5, 6, 7};\n\nvoid setup() {\n  for (int pin : KEYS) pinMode(pin, INPUT_PULLUP);\n  Keyboard.begin();\n}\n\nvoid loop() {\n  for (int i = 0; i < 6; i++) {\n    if (pressed(KEYS[i])) send(shortcut[i]);\n  }\n  knob.update();\n}`;
  const body = sel === "code/macropad.ino" ? ino : sel === "code/shortcuts.json" ? JSON.stringify(Object.fromEntries(keys.map((k: any, i: number) => [`key ${i + 1}`, k[0]])), null, 2) : FILES.find((f) => f[0] === sel)?.[2];
  return (
    <div className="flex h-full">
      <div className="w-[290px] shrink-0 overflow-auto border-line border-r p-3">
        <AIFileTree files={FILES.map(([path, additions]) => ({ path, additions, deletions: 0, status: "added" as const }))} selected={sel} onSelect={setSel} />
      </div>
      <div className="min-w-0 flex-1 overflow-auto p-5">
        <p className="mb-3 text-[13px] font-medium">{sel}</p>
        <pre className="whitespace-pre-wrap font-mono text-[12.5px] leading-6 text-muted">{body}</pre>
      </div>
    </div>
  );
}
