"use client";

import { Check } from "lucide-react";
import type { MouseEvent } from "react";
import { cn } from "@/lib/utils";

/** The round tick of a file. On a photo it sits on a picture, so it brings its own contrast. */
export function SelectMark({
  selected,
  label,
  onToggle,
  onPicture = false,
  className,
}: {
  selected: boolean;
  label: string;
  onToggle: (range: boolean) => void;
  onPicture?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={label}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
      className={cn(
        // The tick is 20px; the pressable area around it is larger.
        "grid size-9 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span
        className={cn(
          "grid size-5 place-items-center rounded-full border-[1.5px] transition-colors duration-(--motion-fast)",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : onPicture
              ? "border-scrim-foreground bg-scrim/25 text-transparent"
              : "border-input text-transparent hover:border-foreground/40",
        )}
      >
        <Check aria-hidden="true" className="size-3" strokeWidth={3} />
      </span>
    </button>
  );
}
