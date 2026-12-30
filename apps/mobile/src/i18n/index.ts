import { getLocales } from "expo-localization";
import { de as deDesktop } from "@yume/desktop/src/i18n/de.ts";
import { en as enDesktop, type Messages as DesktopMessages } from "@yume/desktop/src/i18n/en.ts";
import { es as esDesktop } from "@yume/desktop/src/i18n/es.ts";
import { fr as frDesktop } from "@yume/desktop/src/i18n/fr.ts";
import { setLocale } from "@yume/desktop/src/i18n/index.ts";
import { PUSH_LOCALES, type PushLocale } from "@yume/protocol";
import { de } from "./de.ts";
import { en, type MobileMessages } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";

/** The words of the desktop app, and under `mobile` those it does not have. */
export type Messages = DesktopMessages & { mobile: MobileMessages };

/** The language of the phone, or of Yume in its settings. Read once: the system restarts the app when it changes. */
export const locale: PushLocale = getLocales()
  .map((l) => PUSH_LOCALES.find((known) => known === l.languageCode))
  .find((known) => known !== undefined) ?? "en";

function buildMessages(active: PushLocale): Messages {
  switch (active) {
    case "fr":
      return { ...frDesktop, mobile: fr };
    case "de":
      return { ...deDesktop, mobile: de };
    case "es":
      return { ...esDesktop, mobile: es };
    case "en":
    default:
      return { ...enDesktop, mobile: en };
  }
}

export const t: Messages = buildMessages(locale);

// The numbers and dates of the desktop app (`lib/format.ts`) follow.
void setLocale(locale);
