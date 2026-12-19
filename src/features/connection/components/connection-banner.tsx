"use client";

import { Wifi, WifiOff } from "lucide-react";
import { features } from "@/config";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { useConnectionStatus } from "../use-connection-status";

/**
 * A pill at the top: slides in when the connection drops, says "Back online"
 * when it returns, then goes away by itself. Plain CSS, so it costs nothing
 * while everything is fine. The live region is always in the page so screen
 * readers announce both.
 */
export function ConnectionBanner() {
  const t = useT();
  const status = useConnectionStatus();
  const offline = status === "offline";
  const Icon = offline ? WifiOff : Wifi;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+4rem)] z-50 flex justify-center px-4"
    >
      {status === "online" ? null : (
        <p
          key={status}
          data-status={status}
          className={cn(
            "flex animate-in items-center gap-2 rounded-(--control-radius) px-4 py-2 text-sm font-medium shadow-(--shadow-overlay) duration-(--motion-base) ease-(--ease-ui) fade-in slide-in-from-top-3",
            offline ? "bg-foreground text-background" : "bg-success text-success-foreground",
          )}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {offline
            ? t(features.pwa ? "connection.offlineCached" : "connection.offline")
            : t("connection.online")}
        </p>
      )}
    </div>
  );
}
