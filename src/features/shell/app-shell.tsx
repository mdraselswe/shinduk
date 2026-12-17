"use client";

import { useEffect, type ReactNode } from "react";
import { AppGate, startBackground, startQueueWatch, startSession, useSession } from "@/features/session";
import { useRootFlag } from "@/hooks/use-root-flag";
import { useT } from "@/i18n/client";
import { CommandPalette } from "./command-palette-host";
import { Sidebar } from "./sidebar";
import { TabBar } from "./tab-bar";
import { UploadDock } from "./upload-dock";

/**
 * The signed-in frame. Phones get bottom tabs, desktops a sidebar; each
 * screen brings its own bar (components/app/screen.tsx).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const state = useSession();
  useEffect(() => startSession(), []);
  const ready = state.status === "ready";
  const leader = ready && state.leader;
  useEffect(() => (leader ? startBackground() : undefined), [leader]);
  useEffect(() => (ready ? startQueueWatch() : undefined), [ready]);

  useRootFlag("app", ready);

  if (state.status !== "ready") return <AppGate state={state} />;
  return (
    <div data-app="" className="flex min-h-dvh">
      <Sidebar name={[state.user.firstName, state.user.lastName].filter(Boolean).join(" ")} />
      <div className="flex min-w-0 flex-1 flex-col pb-[calc(var(--tabs-h)+var(--safe-b)+var(--dock-h,0px))] md:pb-0">
        {!state.leader ? (
          <p className="bg-tint px-4 py-2 text-center text-[0.8125rem] text-foreground">
            {t("app.otherTab")}
          </p>
        ) : null}
        <main id="content" className="flex flex-1 flex-col">
          {children}
        </main>
      </div>
      <UploadDock />
      <TabBar />
      <CommandPalette />
    </div>
  );
}
