// "What applies to you?": asked once in a corner of the first screens, and kept in Settings.
import { Button } from "@openform/ui";
import { ROLES, rolesAnswered, toggleRole, useRoles, useRolesAsked } from "../../roles";

export function RoleChips() {
  const has = useRoles();
  return (
    <fieldset className="flex flex-wrap gap-1.5">
      <legend className="sr-only">What applies to you</legend>
      {ROLES.map(([role, name, does]) => (
        <Button
          key={role}
          size="sm"
          variant={has(role) ? "default" : "secondary"}
          className="rounded-full"
          aria-pressed={has(role)}
          title={does}
          onClick={() => toggleRole(role)}
        >
          {name}
        </Button>
      ))}
    </fieldset>
  );
}

export function RoleToast() {
  if (useRolesAsked()) return null;
  return (
    <aside
      aria-label="What applies to you?"
      className="fixed right-4 bottom-4 z-30 grid w-80 gap-2 rounded-2xl bg-card p-4 shadow-lg"
    >
      <h2 className="font-medium">What applies to you?</h2>
      <p className="text-xs text-muted-foreground">
        The AI does the work for everybody. Pick any of these to also do it by hand. You can change this in Settings.
      </p>
      <RoleChips />
      <Button size="sm" variant="ghost" className="justify-self-end rounded-full" onClick={rolesAnswered}>
        Done
      </Button>
    </aside>
  );
}
