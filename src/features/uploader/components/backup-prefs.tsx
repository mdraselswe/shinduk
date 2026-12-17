"use client";

import { useId } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMounted } from "@/hooks/use-mounted";
import { useT } from "@/i18n/client";
import { uploadEngine } from "../engine";
import { connectionType, setUploadPrefs, useUploadPrefs } from "../upload-prefs";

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
    <div className="flex items-start gap-3">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(Boolean(v))}
        aria-describedby={`${id}-hint`}
      />
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-xs text-pretty text-muted-foreground">
          {hint}
        </p>
      </div>
    </div>
  );
}

/** Settings → Backup: how uploads behave on this device. */
export function BackupPrefs() {
  const t = useT();
  const prefs = useUploadPrefs();
  const mounted = useMounted();
  // Only Chrome on Android tells a page whether it is on Wi-Fi or mobile data.
  const knowsNetwork = mounted && connectionType() !== null;

  const setNotify = async (notify: boolean) => {
    if (!notify) return setUploadPrefs({ notify: false });
    if (typeof Notification === "undefined") return toast.error(t("backupPrefs.notifyUnsupported"));
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return toast.error(t("backupPrefs.notifyDenied"));
    setUploadPrefs({ notify: true });
  };

  return (
    <div className="grid gap-4">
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
        checked={prefs.batterySaver}
        onChange={(batterySaver) => {
          setUploadPrefs({ batterySaver });
          uploadEngine.kick();
        }}
        label={t("backupPrefs.battery")}
        hint={t("backupPrefs.batteryHint")}
      />
      <Pref
        checked={prefs.notify}
        onChange={(notify) => void setNotify(notify)}
        label={t("backupPrefs.notify")}
        hint={t("backupPrefs.notifyHint")}
      />
    </div>
  );
}
