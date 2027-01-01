"use client";

import { Download } from "lucide-react";
import { encode } from "uqr";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/i18n/client";
import { saveBlob } from "../save-blob";

/** Pixels per square of the printed picture. */
const SCALE = 24;

/** A link as a QR code, to show on a screen or print for a table. Always black on white, for scanners. */
export function QrDialog({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const t = useT();
  const qr = encode(url, { ecc: "M", border: 2 });
  const path = qr.data
    .flatMap((row, y) => row.map((on, x) => (on ? `M${String(x)} ${String(y)}h1v1h-1z` : "")))
    .join("");

  /** A PNG with the folder's name under the code. */
  const download = () => {
    const side = qr.size * SCALE;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side + SCALE * 4;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    qr.data.forEach((row, y) =>
      row.forEach((on, x) => {
        if (on) ctx.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
      }),
    );
    ctx.font = `bold ${String(SCALE * 2)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, side / 2, side + SCALE * 1.5, side - SCALE * 2);
    canvas.toBlob((blob) => blob && saveBlob(blob, `${name} QR.png`), "image/png");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("drops.qrTitle")}</DialogTitle>
          <DialogDescription>{t("drops.qrHint")}</DialogDescription>
        </DialogHeader>
        <svg
          viewBox={`0 0 ${String(qr.size)} ${String(qr.size)}`}
          role="img"
          aria-label={t("drops.qr", { name })}
          className="mx-auto w-full max-w-64 rounded-(--control-radius)"
          shapeRendering="crispEdges"
        >
          <rect width={qr.size} height={qr.size} fill="white" />
          <path d={path} fill="black" />
        </svg>
        <p className="text-center text-sm font-semibold break-words">{name}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button onClick={download}>
            <Download aria-hidden="true" />
            {t("drops.qrDownload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
