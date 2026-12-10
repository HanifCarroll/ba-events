export const ENTRADAS_BA_HOST = 'entradasba.buenosaires.gob.ar'

// Match the whole hostname boundary for comparison, not to authorize subdomains as sellers.
export function isEntradasBaDomain(hostname: string): boolean {
  const host = hostname.replace(/\.$/, '')
  return host === ENTRADAS_BA_HOST || host.endsWith(`.${ENTRADAS_BA_HOST}`)
}

// Argentine ticket sellers by registrable domain, except the dedicated Entradas BA host.
export const TICKET_SELLERS = ['alternativateatral.com', 'plateanet.com', 'ticketek.com.ar', 'passline.com', 'entradaweb.com.ar',
  'eventbrite.com', 'eventbrite.com.ar', 'tuentrada.com', 'livepass.com.ar', 'allaccess.com.ar', 'venti.com.ar', 'venti.live', 'entradauno.com', 'etickets.com.ar', ENTRADAS_BA_HOST]
