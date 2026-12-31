// "What applies to you?": asked once in a corner of the first screens, and kept in Settings.
import { Button } from "@openform/ui";
import { Switch } from "@openform/ui/components/switch";
import { ROLES, rolesAnswered, toggleRole, useRoles, useRolesAsked } from "../../roles";

export function RoleSwitches() {
  const has = useRoles();
  return (
    <fieldset className="grid gap-2.5">
      <legend className="sr-only">What applies to you</legend>
      {ROLES.map(([role, name, does]) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: the switch is the control inside it.
        <label key={role} className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm">{name}</span>
            <span className="block text-xs text-muted-foreground">{does}</span>
          </span>
          <Switch aria-label={name} checked={has(role)} onCheckedChange={() => toggleRole(role)} />
        </label>
      ))}
    </fieldset>
  );
}

export function RoleToast() {
  if (useRolesAsked()) return null;
  return (
    <aside
      aria-label="What applies to you?"
      className="fixed right-4 bottom-4 z-30 grid w-80 gap-3 rounded-2xl bg-card p-4 shadow-lg"
    >
      <div>
        <h2 className="font-medium">What applies to you?</h2>
        <p className="text-xs text-muted-foreground">The AI does the work for everybody. These add doing it by hand.</p>
      </div>
      <RoleSwitches />
      <Button size="sm" variant="secondary" className="justify-self-end rounded-full" onClick={rolesAnswered}>
        Done
      </Button>
    </aside>
  );
}
