"use client";

import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMounted } from "@/hooks/use-mounted";
import { useT } from "@/i18n/client";
import { androidShell } from "@/infrastructure/native";
import { uploadEngine } from "../engine";
import { battery, connectionType, setUploadPrefs, useUploadPrefs } from "../upload-prefs";

function Pref({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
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
        onCheckedChange={(v) => onChange(Boolean(v))}
        aria-describedby={`${id}-hint`}
      />
    </div>
  );
}

/** Settings → Backup: how uploads behave on this device. Rows for a ListGroup. */
export function BackupPrefs() {
  const t = useT();
  const prefs = useUploadPrefs();
  const mounted = useMounted();
  // Only Chrome on Android tells a page whether it is on Wi-Fi or mobile data.
  const knowsNetwork = mounted && connectionType() !== null;

  const [knowsPower, setKnowsPower] = useState(true);
  useEffect(() => {
    let current = true;
    void battery().then((found) => current && setKnowsPower(found !== null));
    return () => {
      current = false;
    };
  }, []);

  const setNotify = async (notify: boolean) => {
    if (!notify) return setUploadPrefs({ notify: false });
    if (typeof Notification === "undefined") return toast.error(t("backupPrefs.notifyUnsupported"));
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return toast.error(t("backupPrefs.notifyDenied"));
    setUploadPrefs({ notify: true });
  };

  return (
    <>
      <Pref
        checked={prefs.wifiOnly}
        onChange={(wifiOnly) => {
          setUploadPrefs({ wifiOnly });
          uploadEngine.kick();
        }}
        label={t("backupPrefs.wifiOnly")}
        hint={knowsNetwork ? t("backupPrefs.wifiOnlyHint") : t("backupPrefs.wifiUnknown")}
      />
      <Pref
        checked={prefs.chargingOnly}
        onChange={(chargingOnly) => {
          setUploadPrefs({ chargingOnly });
          uploadEngine.kick();
        }}
        label={t("backupPrefs.charging")}
        hint={t(knowsPower ? "backupPrefs.chargingHint" : "backupPrefs.chargingUnknown")}
      />
      <Pref
        checked={prefs.batterySaver}
        onChange={(batterySaver) => {
          setUploadPrefs({ batterySaver });
          uploadEngine.kick();
        }}
        label={t("backupPrefs.battery")}
        hint={t("backupPrefs.batteryHint")}
      />
      {/* The Android app has its own notification, with how much is left. */}
      {mounted && androidShell() ? null : (
        <Pref
          checked={prefs.notify}
          onChange={(notify) => void setNotify(notify)}
          label={t("backupPrefs.notify")}
          hint={t("backupPrefs.notifyHint")}
        />
      )}
    </>
  );
}
