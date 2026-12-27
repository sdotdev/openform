/* Everything here is made-up sample data for judging the look. Nothing ran. */
import { firstContact, LID } from "@/components/twin/geometry"

/** The one number the sample story quotes, so every screen agrees. */
export const CONTACT = firstContact(LID.longLength)!

export const AGENTS = {
  lead: {
    name: "Lead",
    shape: "square",
    model: "Claude Opus",
    task: "Reviewing the lid fix",
  },
  mechanical: {
    name: "Mechanical",
    shape: "triangle",
    model: "Claude Opus",
    task: "Shortening the lid",
  },
  code: {
    name: "Code",
    shape: "hexagon",
    model: "GPT via Codex",
    task: "Waiting for your approval",
  },
  electronics: {
    name: "Electronics",
    shape: "circle",
    model: "Gemini",
    task: "Idle",
  },
  design: { name: "Design", shape: "diamond", model: "OpenCode", task: "Idle" },
} as const

export type AgentId = keyof typeof AGENTS

export const CONVERSATION: {
  from: "you" | AgentId
  text: string
  time: string
}[] = [
  {
    from: "you",
    text: "Lift the arm when I press the button, and keep it inside the case.",
    time: "10:02",
  },
  {
    from: "lead",
    text: "Mechanical will check the case. Code will write the sketch and the servo sweep test.",
    time: "10:02",
  },
  {
    from: "code",
    text: "Sketch written: the button on pin 2 drives the servo on pin 9 from 0° to 90°.",
    time: "10:04",
  },
  {
    from: "mechanical",
    text: `The arm meets the lid at ${CONTACT}°. I suggest shortening the lid and keeping the full swing.`,
    time: "10:06",
  },
]

export const FILES = [
  { path: "mechanical/lid.ts", added: 2, removed: 2 },
  { path: "firmware/arm.ino", added: 34, removed: 0 },
  { path: "tests/arm-sweep.test.ts", added: 18, removed: 3 },
]

export const CODE = `#include <Servo.h>

const int BUTTON = 2;
const int ARM = 9;
Servo arm;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  arm.attach(ARM);
  arm.write(0);
}

void loop() {
  if (digitalRead(BUTTON) == LOW) {
    arm.write(90);
    delay(900);
    arm.write(0);
  }
}`

export const STEPS = [
  { title: "Write the sketch", who: "code" as AgentId, state: "Done" },
  {
    title: "Run the servo sweep in the twin",
    who: "code" as AgentId,
    state: "Clash found",
  },
  {
    title: "Fix the lid",
    who: "mechanical" as AgentId,
    state: "Waiting for you",
  },
  {
    title: "Run the sweep again",
    who: "lead" as AgentId,
    state: "Not started",
  },
]
