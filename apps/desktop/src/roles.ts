// What the user says they are. It only opens up doing things by hand: the AI is there for everybody.
import { useSyncExternalStore } from "react";
import { keep, read } from "./own";

export const ROLES = [
  ["cad", "CAD engineer", "The model opens in CAD mode."],
  ["code", "Programmer", "Code and files can be edited straight away."],
  ["design", "Designer", "The model opens in CAD mode, to shape cases."],
  ["electronics", "Electrical engineer", "Wiring opens ready to add wires."],
] as const;
export type Role = (typeof ROLES)[number][0];

const ROLES_KEY = "openform.roles";
/** Set once the question was answered or put away. */
const ASKED = "openform.roles-asked";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => {
  for (const listener of listeners) listener();
};

export const rolesNow = () => read(ROLES_KEY).split(" ").filter(Boolean) as Role[];

export function toggleRole(role: Role) {
  const now = rolesNow();
  keep(ROLES_KEY, (now.includes(role) ? now.filter((r) => r !== role) : [...now, role]).join(" "));
  changed();
}

export function rolesAnswered() {
  keep(ASKED, "1");
  changed();
}

export function useRoles() {
  const text = useSyncExternalStore(subscribe, () => read(ROLES_KEY));
  const roles = text.split(" ");
  return (role: Role) => roles.includes(role);
}

export const useRolesAsked = () => useSyncExternalStore(subscribe, () => read(ASKED) !== "");

/** What each field is called when it is typed in the chat, after "/". */
export const COMMANDS = { cad: "CAD", code: "code", electronics: "electronics", design: "design" } as const;

/** "/cad", "/code off", "/electronics why does it reset?": the field, on or off, and the rest of the words. */
export function expertCommand(words: string) {
  const [, role, off, rest] = /^\s*\/(cad|code|electronics|design)(?![\w-])(\s+off\b)?\s*([\s\S]*)$/i.exec(words) ?? [];
  if (!role) return undefined;
  return { role: role.toLowerCase() as Role, on: !off, rest: (rest ?? "").trim() };
}

export function setRole(role: Role, on: boolean) {
  if (rolesNow().includes(role) !== on) toggleRole(role);
}

/** What the AI is told with a request, so that it talks to an expert as one. Nothing for everybody else. */
export function expertWords() {
  const fields = rolesNow()
    .filter((role) => role in COMMANDS)
    .map((role) => COMMANDS[role]);
  if (!fields.length) return "";
  return `(I am an expert in ${fields.join(" and ")}. In that, use the exact terms and numbers, and skip the basics.)`;
}
