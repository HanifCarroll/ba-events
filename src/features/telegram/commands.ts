import { SURFACE_COPY_EN, SURFACE_COPY_ES } from "#shared/copy/index.ts";
import { SITE_ORIGIN } from "#shared/domain/links.ts";

import type { TelegramReplyMarkup } from "./client.ts";
import type { TelegramCommand } from "./update.ts";

export const PRIVACY_URL = `${SITE_ORIGIN}/privacy`;

export const COPY = {
  en: SURFACE_COPY_EN.telegram.commands,
  es: SURFACE_COPY_ES.telegram.commands,
} as const;

export function localeFrom(
  languageCode?: string,
  conversationLocale?: unknown
): "en" | "es" {
  if (conversationLocale === "en" || conversationLocale === "es")
    return conversationLocale;
  return languageCode?.toLowerCase().startsWith("es") ? "es" : "en";
}

export function privacyKeyboard(locale: "en" | "es") {
  return {
    inline_keyboard: [[{ text: COPY[locale].privacyButton, url: PRIVACY_URL }]],
  };
}

export function commandReply(
  command: Exclude<TelegramCommand, "delete">,
  locale: "en" | "es"
): {
  text: string;
  replyMarkup?: TelegramReplyMarkup;
} {
  if (command === "start") {
    return {
      text: `${COPY[locale].start}\n\n${PRIVACY_URL}`,
      replyMarkup: { remove_keyboard: true },
    };
  }
  if (command === "help") return { text: COPY[locale].help };
  if (command === "privacy")
    return { text: COPY[locale].privacy, replyMarkup: privacyKeyboard(locale) };
  return { text: COPY[locale].fresh };
}
