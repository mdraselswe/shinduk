import { Input } from "@/components/ui/input";
import { cleanPin, PIN_MAX } from "../lock";

/** Digits shown as dots, with the phone's number keyboard. */
export function PinInput({
  id,
  value,
  onChange,
  invalid = false,
  disabled = false,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (pin: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  describedBy?: string | undefined;
}) {
  return (
    <Input
      id={id}
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={PIN_MAX}
      value={value}
      onChange={(event) => onChange(cleanPin(event.target.value))}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className="text-center text-lg tracking-[0.5em]"
    />
  );
}
