// Expert mode in the chat: "/" offers the fields, and those that are on are shown, each with a way off.
import { Button } from "@openform/ui";
import { X as XIcon } from "@openform/ui/icons";
import { COMMANDS, type Role, setRole, useRoles } from "../roles";

const FIELDS = Object.entries(COMMANDS) as [Role, string][];

export function Expert({ draft, pick }: { draft: string; pick: (role: Role) => void }) {
  const has = useRoles();
  const typed = /^\/(\w*)$/.exec(draft.trim())?.[1]?.toLowerCase();
  const offered = typed === undefined ? [] : FIELDS.filter(([role]) => role.startsWith(typed));
  const on = FIELDS.filter(([role]) => has(role));
  if (offered.length) {
    return (
      <fieldset className="grid gap-0.5 rounded-2xl bg-card p-1">
        <legend className="sr-only">Expert mode for</legend>
        {offered.map(([role, name]) => (
          <Button
            key={role}
            variant="ghost"
            size="sm"
            className="justify-between rounded-lg"
            onClick={() => pick(role)}
          >
            <span className="font-mono">/{role}</span>
            <span className="text-muted-foreground">Expert mode for {name}</span>
          </Button>
        ))}
      </fieldset>
    );
  }
  if (!on.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <span>Expert in</span>
      {on.map(([role, name]) => (
        <Button
          key={role}
          variant="secondary"
          size="sm"
          className="h-6 rounded-full px-2 text-xs"
          aria-label={`Turn off expert mode for ${name}`}
          onClick={() => setRole(role, false)}
        >
          {name}
          <XIcon aria-hidden />
        </Button>
      ))}
    </div>
  );
}
