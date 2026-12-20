import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** A switch with its words, as a row in a dialog's list. */
export function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="text-[0.9375rem] font-medium md:text-sm">
          {label}
        </Label>
        {hint ? (
          <p id={`${id}-hint`} className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
            {hint}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(Boolean(v))}
        {...(hint ? { "aria-describedby": `${id}-hint` } : {})}
      />
    </div>
  );
}
