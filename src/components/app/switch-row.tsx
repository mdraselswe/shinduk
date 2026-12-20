"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** A setting that is on or off, as a row for a ListGroup. */
export function SwitchRow({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-16 items-center gap-4 px-4 py-3 md:px-5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="text-[0.9375rem] font-medium md:text-sm">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
          {hint}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(Boolean(v))}
        aria-describedby={`${id}-hint`}
      />
    </div>
  );
}
