"use client";

import { Eraser } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ListGroup, ListRow } from "@/components/app/list-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { features } from "@/config";
import { useFormatter, useT } from "@/i18n/client";
import { forgetPeople, setPeopleEnabled } from "../people-store";
import { usePeopleOn, useScanProgress } from "../use-people";

/** Settings → People: the switch, how far it has got, and "forget all faces". */
export function PeopleSettings() {
  const t = useT();
  const fmt = useFormatter();
  const id = useId();
  const on = usePeopleOn();
  const { data } = useScanProgress();
  const [forgetting, setForgetting] = useState(false);
  if (!features.people) return null;
  return (
    <ListGroup title={t("settings.people")} note={t("settings.peopleNote")}>
      <div className="flex min-h-16 items-center gap-4 px-4 py-3 md:px-5">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Label htmlFor={id} className="text-[0.9375rem] font-medium md:text-sm">
            {t("settings.peopleOn")}
          </Label>
          <p id={`${id}-hint`} className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
            {on && data.total > 0
              ? data.done >= data.total
                ? t("people.scanDone", { total: fmt.number(data.total) })
                : t("people.scanning", { done: fmt.number(data.done), total: fmt.number(data.total) })
              : t("settings.peopleOnHint")}
          </p>
        </div>
        <Switch
          id={id}
          checked={on}
          onCheckedChange={(v) => setPeopleEnabled(Boolean(v))}
          aria-describedby={`${id}-hint`}
        />
      </div>
      <ListRow
        icon={Eraser}
        tone={5}
        title={t("settings.peopleForget")}
        sub={t("settings.peopleForgetSub")}
        onClick={() => setForgetting(true)}
      />
      <ConfirmDialog
        open={forgetting}
        onOpenChange={setForgetting}
        title={t("settings.peopleForget")}
        body={t("settings.peopleForgetBody")}
        confirmLabel={t("settings.peopleForget")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={async () => {
          await forgetPeople();
          setForgetting(false);
          toast.success(t("settings.peopleForgot"));
        }}
      />
    </ListGroup>
  );
}
