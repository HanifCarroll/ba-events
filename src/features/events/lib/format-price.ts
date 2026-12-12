import * as m from "#paraglide/messages.js";
import { getLocale } from "#paraglide/runtime.js";

export function formatPaidPrice(
  price: number,
  advance = false,
  locale = getLocale()
): string {
  if (!advance || price <= 0) return `$${price.toLocaleString("es-AR")} ARS`;
  const amount = `$${price.toLocaleString(locale === "en" ? "en-US" : "es-AR")}`;
  return m.event_price_advance({ amount }, { locale });
}

export function formatPrice(
  price: number | null,
  isFree: boolean,
  advance = false,
  locale = getLocale()
): string {
  if (isFree || price === 0) return m.event_free({}, { locale });
  if (price === null) return m.event_price_tba({}, { locale });
  return formatPaidPrice(price, advance, locale);
}
