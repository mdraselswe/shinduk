"use client";

import { Menu } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { site } from "@/config";
import { useT } from "@/i18n/client";

/** The phone's menu, loaded when it is first opened (site-header.tsx), and open at once. */
export default function SiteMenu({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <Sheet defaultOpen>
      <SheetTrigger
        render={
          <Button variant="ghost" size="icon" className="md:hidden" aria-label={t("nav.menu")}>
            <Menu aria-hidden="true" />
          </Button>
        }
      />
      <SheetContent side="right" className="w-72">
        <SheetTitle className="px-4 pt-4">{site.name}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
