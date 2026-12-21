import {
  BookImage,
  CloudUpload,
  Folder,
  FolderInput,
  House,
  Images,
  Link2,
  LockKeyhole,
  Settings,
  Trash2,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { ROUTES, type AppRoute } from "@/config/routes";
import { useLocale } from "@/i18n/client";
import type { MessageKey } from "@/i18n";
import { localeHref } from "@/lib/locale-href";

export interface NavItem {
  href: AppRoute;
  label: MessageKey;
  icon: LucideIcon;
}

const home: NavItem = { href: ROUTES.app, label: "app.home", icon: House };
const photos: NavItem = { href: ROUTES.photos, label: "app.photos", icon: Images };
const albums: NavItem = { href: ROUTES.albums, label: "app.albums", icon: BookImage };
const people: NavItem = { href: ROUTES.people, label: "app.people", icon: UsersRound };
const files: NavItem = { href: ROUTES.files, label: "app.files", icon: Folder };
const upload: NavItem = { href: ROUTES.upload, label: "app.upload", icon: CloudUpload };
const vault: NavItem = { href: ROUTES.vault, label: "app.vault", icon: LockKeyhole };
const shares: NavItem = { href: ROUTES.shares, label: "app.shares", icon: Link2 };
const drops: NavItem = { href: ROUTES.drops, label: "app.drops", icon: FolderInput };
const trash: NavItem = { href: ROUTES.trash, label: "app.trash", icon: Trash2 };
const settings: NavItem = { href: ROUTES.settings, label: "app.settings", icon: Settings };

/** Desktop sidebar: what you browse, then what you keep apart. Settings sits at the bottom. */
export const SIDEBAR: readonly (readonly NavItem[])[] = [
  [home, photos, albums, people, files, upload],
  [vault, shares, drops, trash],
];
/** Phone: four tabs, the rest behind "More". */
export const TABS: readonly NavItem[] = [home, photos, upload, files];
export const MORE: readonly NavItem[] = [albums, people, vault, shares, drops, trash, settings];
export const ALL_NAV: readonly NavItem[] = [...SIDEBAR.flat(), settings];
export const SETTINGS_NAV = settings;

/** Says whether a route is the one on screen (a section also covers its sub-pages). */
export function useActive(): (href: string) => boolean {
  const pathname = usePathname().replace(/\/$/, "");
  const locale = useLocale();
  return (href) => {
    const target = localeHref(locale, href).replace(/\/$/, "");
    return pathname === target || (href !== ROUTES.app && pathname.startsWith(`${target}/`));
  };
}
