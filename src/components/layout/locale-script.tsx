import { InlineScript } from "@/components/ui/inline-script";
import { DEFAULT_LOCALE, PREFIXED_LOCALES } from "@/config/locale";
import { STORAGE_KEYS } from "@/lib/storage";

/**
 * Opens the language the person picked (LocaleSwitcher saves it). The
 * installed app, Android's share sheet and old links all start at the default
 * language's address; this moves on to theirs before anything is painted.
 * Only runs on default-language pages, so it can't loop.
 */
const code = `(function(){try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEYS.locale)})),o=${JSON.stringify(PREFIXED_LOCALES)},l=location,f=l.pathname.split("/")[1];if(o.indexOf(s)>-1&&o.indexOf(f)<0)l.replace("/"+s+l.pathname+l.search+l.hash)}catch(e){}})()`;

export function LocaleScript({ locale }: { locale: string }) {
  if (locale !== DEFAULT_LOCALE || PREFIXED_LOCALES.length === 0) return null;
  return <InlineScript html={code} />;
}
