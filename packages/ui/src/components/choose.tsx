/**
 * openform's dropdown: `ui/select` with the props of a native `<select>`, so a
 * list is written with `<option>` and `<optgroup>` and never opens the system's menu.
 */
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@openform/ui/components/select";
import { cn } from "cn";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

type Props = {
  id?: string | undefined;
  name?: string | undefined;
  value?: (string | number) | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-label"?: string | undefined;
  onChange?: ((event: { target: { value: string } }) => void) | undefined;
  children: ReactNode;
};

type Entry = { value: string; disabled: boolean; label: ReactNode };
type Group = { title?: string | undefined; entries: Entry[] };

type Read = ReactElement<{
  value?: (string | number) | undefined;
  label?: string | undefined;
  disabled?: boolean | undefined;
  children?: ReactNode;
}>;

/** The `<option>` and `<optgroup>` children, in order. An option with no value takes its words. */
export function entries(children: ReactNode): Group[] {
  const groups: Group[] = [];
  const add = (node: ReactNode, into?: Group) => {
    for (const child of Children.toArray(node)) {
      if (!isValidElement(child)) continue;
      const { type, props } = child as Read;
      if (type === "optgroup") {
        const group = { title: props.label, entries: [] };
        groups.push(group);
        add(props.children, group);
      } else if (type === "option") {
        let group = into ?? groups.at(-1);
        if (!group || (!into && group.title !== undefined)) {
          group = { entries: [] };
          groups.push(group);
        }
        group.entries.push({
          value: String(props.value ?? Children.toArray(props.children).join("")),
          disabled: props.disabled ?? false,
          label: props.children,
        });
      } else {
        // A fragment.
        add(props.children, into);
      }
    }
  };
  add(children);
  return groups;
}

export function Choose({ id, name, value, disabled, className, onChange, children, ...rest }: Props) {
  const groups = entries(children);
  const all = groups.flatMap((g) => g.entries);
  const now = value === undefined ? undefined : String(value);
  return (
    <Select
      name={name}
      value={now}
      defaultValue={now === undefined ? all[0]?.value : undefined}
      disabled={disabled}
      onValueChange={(next) => onChange?.({ target: { value: String(next) } })}
    >
      <SelectTrigger id={id} size="sm" aria-label={rest["aria-label"]} className={cn(className)}>
        <SelectValue>{(chosen) => all.find((e) => e.value === chosen)?.label ?? String(chosen ?? "")}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="w-auto min-w-(--anchor-width)">
        {groups.map((group, n) => (
          <SelectGroup key={group.title ?? n}>
            {group.title !== undefined && <SelectLabel>{group.title}</SelectLabel>}
            {group.entries.map((e) => (
              <SelectItem key={e.value} value={e.value} data-value={e.value} disabled={e.disabled}>
                {e.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
