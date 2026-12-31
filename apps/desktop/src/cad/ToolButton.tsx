// One tool in the CAD bar: its picture with its name under it.
import { Button } from "@openform/ui";
import type { Icon as LucideIcon } from "@openform/ui/icons";

export function ToolButton({
  name,
  icon: Icon,
  on,
  off,
  why,
  press,
}: {
  name: string;
  icon: LucideIcon;
  on?: boolean;
  off?: boolean;
  why?: string;
  press: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-auto min-w-9 flex-col gap-0.5 rounded-lg px-1 py-1 text-[0.625rem] aria-pressed:bg-muted"
      aria-label={name}
      aria-pressed={on}
      disabled={off}
      title={off ? why : name}
      onClick={press}
    >
      <Icon aria-hidden className="size-4" />
      {name}
    </Button>
  );
}
