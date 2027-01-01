"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import { DropError, type DropApi } from "../drop-api";
import {
  forgetUpload,
  newMemory,
  sendFiles,
  withoutThere,
  type Outgoing,
  type SendMemory,
  type SendProgress,
} from "../drop-transfer";

interface There {
  name: string;
  folder: string;
  size: number;
  modified: number;
}

/**
 * Uploads into a shared folder: files already there are left out, and after a
 * lost connection the rest is sent from where it stopped, big files too.
 */
export function useSending({
  target,
  there,
  onEnd,
  onSent,
}: {
  target: () => Promise<{ api: DropApi; key: CryptoKey } | null>;
  /** This sender's files in the folder now. */
  there: readonly There[];
  onEnd: () => void;
  onSent?: (id: string, file: File) => void;
}) {
  const t = useT();
  const [sending, setSending] = useState<SendProgress | null>(null);
  const [rest, setRest] = useState<Outgoing[]>([]);
  const memory = useRef<SendMemory | null>(null);
  const stopper = useRef<AbortController | null>(null);

  const reason = (error: unknown) => {
    const code = error instanceof DropError ? error.code : "";
    return t(code === "quota" ? "drops.quota" : code === "too_many" ? "drops.tooMany" : "drops.sendFailed");
  };

  const run = async (chosen: readonly Outgoing[]) => {
    const fresh = withoutThere(chosen, there);
    if (fresh.length < chosen.length)
      toast.info(t("drops.alreadyHere", { count: chosen.length - fresh.length }));
    setRest([]);
    if (fresh.length === 0) return;
    const to = await target();
    if (!to) return;
    const known = memory.current ?? newMemory();
    memory.current = known;
    if (onSent) known.sent = onSent;
    const stop = new AbortController();
    stopper.current = stop;
    setSending({ done: 0, total: 1, files: fresh.length, sent: 0 });
    try {
      const sent = await sendFiles(to.api, to.key, fresh, setSending, stop.signal, known);
      memory.current = null;
      toast.success(t("drops.sent", { count: sent }));
    } catch (error) {
      if (stop.signal.aborted) {
        await forgetUpload(to.api, known);
        memory.current = null;
        toast(t("drops.stopped"));
      } else {
        setRest(fresh.filter((o) => !known.done.has(o.file)));
        toast.error(reason(error));
      }
    }
    setSending(null);
    onEnd();
  };

  const giveUp = async () => {
    setRest([]);
    const known = memory.current;
    memory.current = null;
    const to = known?.parts.size ? await target() : null;
    if (known && to) await forgetUpload(to.api, known);
    onEnd();
  };

  return {
    sending,
    /** How many files of the last upload did not arrive. */
    left: rest.length,
    send: (chosen: Outgoing[]) => void run([...rest, ...chosen]),
    resend: () => void run(rest),
    giveUp: () => void giveUp(),
    stop: () => stopper.current?.abort(),
  };
}
