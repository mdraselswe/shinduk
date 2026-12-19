"use client";

import { Check, ChevronDown, Copy, MonitorCheck } from "lucide-react";
import { toast } from "sonner";
import { IconTile } from "@/components/app/icon-tile";
import { Button } from "@/components/ui/button";
import { InstallLink } from "@/features/pwa";
import { useMounted } from "@/hooks/use-mounted";
import { useT } from "@/i18n/client";
import { phonePlatform } from "../platform";
import { canPickFolders } from "../sources";

function installedApp(): boolean {
  return ["standalone", "window-controls-overlay", "minimal-ui"].some(
    (mode) => window.matchMedia(`(display-mode: ${mode})`).matches,
  );
}

/**
 * PC only: make backups start with the computer. Chrome and Edge can start an
 * installed app at sign-in; a page can't switch that on, so we show the steps.
 */
export function PcStartup() {
  const t = useT();
  const mounted = useMounted();
  if (!mounted || phonePlatform() !== "other" || !canPickFolders()) return null;
  const installed = installedApp();
  const edge = /Edg\//.test(navigator.userAgent);
  const appsUrl = edge ? "edge://apps" : "chrome://apps";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(appsUrl);
      toast.success(t("pcStartup.copied"));
    } catch {
      toast(appsUrl);
    }
  };

  return (
    <details className="group overflow-hidden rounded-3xl bg-card text-sm shadow-(--shadow-card)">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3.5 px-4 py-3 text-[0.9375rem] font-semibold outline-none hover:bg-muted/60 focus-visible:bg-muted md:text-sm [&::-webkit-details-marker]:hidden">
        <IconTile icon={MonitorCheck} tone={2} />
        <span className="flex-1 text-pretty">{t("pcStartup.title")}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <ol className="grid list-decimal gap-2.5 border-t py-4 pr-4 pl-9 text-pretty text-muted-foreground">
        <li>
          {installed ? (
            <span className="inline-flex items-center gap-1.5 text-success">
              <Check aria-hidden="true" className="size-4" />
              {t("pcStartup.installed")}
            </span>
          ) : (
            <>
              {t("pcStartup.install")}{" "}
              <InstallLink className="font-medium text-primary underline-offset-4 hover:underline" />
            </>
          )}
        </li>
        <li>
          {t(edge ? "pcStartup.edge" : "pcStartup.chrome", { url: appsUrl })}{" "}
          <Button variant="outline" size="xs" onClick={() => void copy()}>
            <Copy aria-hidden="true" />
            {t("pcStartup.copy", { url: appsUrl })}
          </Button>
        </li>
        <li>{t("pcStartup.keep")}</li>
      </ol>
    </details>
  );
}
