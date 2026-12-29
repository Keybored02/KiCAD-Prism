import type { ReactNode } from "react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
}

// A menu item cannot have an empty value, so an empty option carries this one inside the menu.
const EMPTY = "__empty__";

/**
 * A choice from a short list of options, in place of a native `<select>`.
 * An option may have the empty value, as "None" or "Default" often do.
 */
export function OptionSelect({ id, label, title, value, options, onChange, placeholder, disabled, required, invalid, describedBy, size = "default", className }: {
  id?: string;
  /** The accessible name, when no `<Label htmlFor>` points at `id`. */
  label?: string;
  title?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  /** Shown while `value` matches no option. */
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  size?: "sm" | "default";
  className?: string;
}) {
  const known = options.some((option) => option.value === value);
  return (
    <Select
      value={known ? value || EMPTY : ""}
      // Inside a form the menu reports an empty value when code changes it: that is no choice.
      onValueChange={(next) => { if (next) onChange(next === EMPTY ? "" : next); }}
      disabled={disabled}
      required={required}
    >
      <SelectTrigger
        id={id}
        size={size}
        title={title}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className={cn("max-w-full", className)}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value || EMPTY} title={option.title} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
