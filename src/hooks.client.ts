import { discoveryLocale } from "#features/discovery/lib/discovery-locale.ts";
import { getLocale, overwriteGetLocale } from "#paraglide/runtime.js";

const preferredLocale = getLocale;
overwriteGetLocale(
  () => discoveryLocale(window.location.pathname) ?? preferredLocale()
);
