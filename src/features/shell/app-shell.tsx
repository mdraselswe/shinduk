"use client";

import { useEffect, useEffectEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { LockScreen, startAppLock, useAppLock } from "@/features/app-lock";
import { UpdateNotice } from "@/features/app-update";
import { InboxHost } from "@/features/scan";
import { AppGate, startBackground, startQueueWatch, startSession, useSession } from "@/features/session";
import { takeLostPick } from "@/features/uploader";
import { useRootFlag } from "@/hooks/use-root-flag";
import { useT } from "@/i18n/client";
import { prepareAndroid } from "@/infrastructure/native";
import { CommandPalette } from "./command-palette-host";
import { ShellStatus } from "./shell-status";
import { Sidebar } from "./sidebar";
import { TabBar } from "./tab-bar";
import { UploadDock } from "./upload-dock";

prepareAndroid();

/**
 * The signed-in frame. Phones get bottom tabs, desktops a sidebar; each
 * screen brings its own bar (components/app/screen.tsx).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const state = useSession();
  const lock = useAppLock();
  useEffect(() => startSession(), []);
  const ready = state.status === "ready";
  const leader = ready && state.leader;
  useEffect(() => (leader ? startBackground() : undefined), [leader]);
  useEffect(() => (ready ? startQueueWatch() : undefined), [ready]);

  useEffect(() => (ready ? startAppLock() : undefined), [ready]);

  // The phone closed Shinduk while getting a big pick ready. It may open again on
  // any screen (the installed app starts at Home), so this is said here.
  const lostPick = useEffectEvent(() => {
    if (takeLostPick()) toast.warning(t("upload.pickLost"), { duration: Infinity, closeButton: true });
  });
  useEffect(() => {
    if (ready) lostPick();
  }, [ready]);

  useRootFlag("app", ready);

  if (state.status !== "ready") return <AppGate state={state} />;
  if (lock.status === "unknown") return <AppGate state={{ status: "booting" }} />;
  // Nothing of the library is drawn before the first unlock; later the screens wait under the lock.
  if (!lock.seen) return <LockScreen />;
  return (
    <div data-app="" className="glow flex min-h-dvh">
      <Sidebar name={[state.user.firstName, state.user.lastName].filter(Boolean).join(" ")} />
      <div className="flex min-w-0 flex-1 flex-col pb-[calc(var(--tabs-h)+var(--safe-b)+var(--dock-h,0px))] md:pb-0">
        {!state.leader ? (
          <p className="mx-4 mt-3 rounded-2xl bg-tint px-4 py-2.5 text-center text-[0.8125rem] font-medium text-foreground md:mx-8 md:mt-5">
            {t("app.otherTab")}
          </p>
        ) : null}
        <main id="content" className="flex flex-1 flex-col">
          {children}
        </main>
      </div>
      <UploadDock />
      <TabBar />
      <ShellStatus />
      <CommandPalette />
      {/* Their dialogs would lie above the lock. */}
      {lock.status === "locked" ? (
        <LockScreen />
      ) : (
        <>
          <InboxHost />
          <UpdateNotice />
        </>
      )}
    </div>
  );
}
