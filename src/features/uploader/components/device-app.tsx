"use client";

import { BatteryCharging, Download, MonitorCheck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { IconTile } from "@/components/app/icon-tile";
import { ListRow } from "@/components/app/list-group";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { site } from "@/config";
import { useMounted } from "@/hooks/use-mounted";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { androidShell, desktopShell, type AndroidShell, type DesktopShell } from "@/infrastructure/native";
import { deviceOs, downloadUrl, type DeviceOs } from "../app-download";

const CARD = "divide-y overflow-hidden rounded-3xl bg-card shadow-(--shadow-card)";

/** In the desktop app: start with the computer or not. */
function Autostart({ shell }: { shell: DesktopShell }) {
  const t = useT();
  const id = useId();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    void shell.getAutostart().then((value) => current && setOn(value));
    return () => {
      current = false;
    };
  }, [shell]);

  return (
    <div className={CARD}>
      <div className="flex min-h-16 items-center gap-3.5 px-4 py-3 md:px-5">
        <IconTile icon={MonitorCheck} tone={2} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Label htmlFor={id} className="text-[0.9375rem] font-medium md:text-sm">
            {t("deviceApp.autostart")}
          </Label>
          <p id={`${id}-hint`} className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
            {t("deviceApp.autostartHint")}
          </p>
        </div>
        <Switch
          id={id}
          checked={on ?? false}
          disabled={on === null}
          onCheckedChange={(value) => void shell.setAutostart(Boolean(value)).then(setOn)}
          aria-describedby={`${id}-hint`}
        />
      </div>
    </div>
  );
}

/** In the Android app: leave to run in the background, and a newer version when there is one. */
function AndroidCard({ shell }: { shell: AndroidShell }) {
  const t = useT();
  const [state, setState] = useState<{ version: number; unrestricted: boolean } | null>(null);
  useEffect(() => {
    let current = true;
    void shell.call("hello").then((value) => current && setState(value));
    return () => {
      current = false;
    };
  }, [shell]);
  if (!state) return null;
  const old = state.version < site.apps.androidVersion;
  if (!old && state.unrestricted) return null;

  const allow = async () => {
    const unrestricted = await shell.call("unrestrict");
    setState({ ...state, unrestricted });
  };
  return (
    <div className={CARD}>
      {state.unrestricted ? null : (
        <ListRow
          icon={BatteryCharging}
          tone={5}
          title={t("deviceApp.background")}
          sub={t("deviceApp.backgroundHint")}
          trailing={
            <Button size="sm" onClick={() => void allow()}>
              {t("deviceApp.allow")}
            </Button>
          }
        />
      )}
      {old ? (
        <ListRow
          icon={Download}
          tone={2}
          title={t("deviceApp.update")}
          sub={t("deviceApp.updateSub")}
          onClick={() => window.location.assign(downloadUrl("android"))}
        />
      ) : null}
    </div>
  );
}

const FIRST_TIME: Record<DeviceOs, MessageKey | null> = {
  windows: "deviceApp.firstWindows",
  mac: "deviceApp.firstMac",
  linux: null,
  android: "deviceApp.firstAndroid",
};

/**
 * A browser stops backing up when it closes; the installed apps don't
 * (docs/adr/0012). So a browser gets the download for its device, and an app
 * the few settings only it has.
 */
export function DeviceApp() {
  const t = useT();
  const mounted = useMounted();
  if (!mounted) return null;
  const desktop = desktopShell();
  if (desktop) return <Autostart shell={desktop} />;
  const android = androidShell();
  if (android) return <AndroidCard shell={android} />;
  const os = deviceOs(navigator.userAgent, navigator.maxTouchPoints);
  if (!os) return null;
  const first = FIRST_TIME[os];
  return (
    <div className={CARD}>
      <ListRow
        icon={Download}
        tone={2}
        title={t(os === "android" ? "deviceApp.getAndroid" : "deviceApp.get")}
        sub={t(os === "android" ? "deviceApp.getAndroidSub" : "deviceApp.getSub")}
        onClick={() => window.location.assign(downloadUrl(os))}
      />
      {first ? (
        <p className="px-4 py-3 text-xs text-pretty text-muted-foreground md:px-5">{t(first)}</p>
      ) : null}
    </div>
  );
}
