import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/features/shell";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The signed-in app. Every screen is a client component: the data lives in this browser. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
