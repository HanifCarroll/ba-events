export const ENTRADAS_BA_HOST = "entradasba.buenosaires.gob.ar";

// Match the whole hostname boundary for comparison, not to authorize subdomains as sellers.
export function isEntradasBaDomain(hostname: string): boolean {
  const host = hostname.replace(/\.$/, "");
  return host === ENTRADAS_BA_HOST || host.endsWith(`.${ENTRADAS_BA_HOST}`);
}

export const ALTERNATIVA_HOSTS = ["alternativateatral.com", "alternativa.ar"];
export const EVENTBRITE_HOSTS = ["eventbrite.com", "eventbrite.com.ar"];

// Argentine ticket sellers. Official-page verification applies the host-specific exceptions.
export const TICKET_SELLERS = [
  ...ALTERNATIVA_HOSTS,
  "plateanet.com",
  "ticketek.com.ar",
  "passline.com",
  "entradaweb.com.ar",
  ...EVENTBRITE_HOSTS,
  "tuentrada.com",
  "livepass.com.ar",
  "allaccess.com.ar",
  "venti.com.ar",
  "venti.live",
  "entradauno.com",
  "etickets.com.ar",
  ENTRADAS_BA_HOST,
];
