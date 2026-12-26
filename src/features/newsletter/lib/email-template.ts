import { getSurfaceCopy, type AppLocale } from "#shared/copy/index.ts";
import { formatAdmissionForTelegram } from "#shared/domain/admission.ts";
import { SITE_ORIGIN } from "#shared/domain/links.ts";

export interface NewsletterDigestEvent {
  readonly id: string;
  readonly name: string;
  readonly startsAt: string;
  readonly doorsAt?: string | null | undefined;
  readonly timeTba: boolean;
  readonly isAllDay: boolean;
  readonly venueName: string | null;
  readonly neighborhood: string | null;
  readonly price: number | null;
  readonly isFree: boolean;
  readonly payWhatYouCan: boolean;
  readonly summary: string | null;
}

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export const NEWSLETTER_CONFIRM_FROM = {
  name: "BA Eventos",
  email: "accounts@baeventos.com",
} as const;

export const NEWSLETTER_BROADCAST_FROM =
  "BA Eventos <finde@agenda.baeventos.com>";
export const NEWSLETTER_REPLY_TO = "hola@baeventos.com";

const BA_TIMEZONE = "America/Argentina/Buenos_Aires";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatBaDayAndTime(
  event: Pick<
    NewsletterDigestEvent,
    "startsAt" | "doorsAt" | "timeTba" | "isAllDay"
  >,
  locale: AppLocale
): string {
  const copy = getSurfaceCopy(locale).newsletter.digestEmail;
  const date = new Date(event.startsAt);
  if (Number.isNaN(date.getTime())) return event.startsAt;

  const loc = locale === "es" ? "es-AR" : "en-US";
  const dayPart = new Intl.DateTimeFormat(loc, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: BA_TIMEZONE,
  }).format(date);

  if (event.isAllDay) return dayPart;
  if (event.timeTba) return `${dayPart} · ${copy.timeTbaLabel}`;

  const timePart = new Intl.DateTimeFormat(loc, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: BA_TIMEZONE,
  }).format(date);

  const suffix = locale === "es" ? `${timePart} h` : timePart;
  if (event.doorsAt) {
    const doorsDate = new Date(event.doorsAt);
    if (!Number.isNaN(doorsDate.getTime())) {
      const doorsPart = new Intl.DateTimeFormat(loc, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: BA_TIMEZONE,
      }).format(doorsDate);
      if (doorsPart !== timePart) {
        return `${dayPart} · ${suffix} (${copy.doorsLabel} ${doorsPart})`;
      }
    }
  }
  return `${dayPart} · ${suffix}`;
}

function formatAdmissionLabel(
  event: Pick<NewsletterDigestEvent, "price" | "isFree" | "payWhatYouCan">,
  locale: AppLocale
): string | null {
  return formatAdmissionForTelegram(
    {
      price: event.price,
      is_free: event.isFree,
      payWhatYouCan: event.payWhatYouCan,
    },
    locale
  );
}

function truncateSummary(summary: string | null, max = 180): string | null {
  if (!summary) return null;
  const normalized = summary.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length <= max) return normalized;
  const cut = normalized.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function buildNewsletterUtmUrl(
  path: string,
  weekFriday: string,
  locale: AppLocale
): string {
  const url = new URL(path, SITE_ORIGIN);
  url.searchParams.set("utm_source", "newsletter");
  url.searchParams.set("utm_medium", "email");
  url.searchParams.set("utm_campaign", `este-finde-${weekFriday}`);
  url.searchParams.set("utm_content", locale);
  return url.toString();
}

export function formatWeekendSubject(
  weekFriday: string,
  locale: AppLocale
): string {
  const copy = getSurfaceCopy(locale).newsletter.digestEmail;
  const fridayDate = new Date(`${weekFriday}T12:00:00Z`);
  if (Number.isNaN(fridayDate.getTime())) {
    return `${copy.subjectPrefix} (${weekFriday})`;
  }
  const sundayDate = new Date(fridayDate.getTime() + 2 * 86_400_000);
  const loc = locale === "es" ? "es-AR" : "en-US";
  const friDay = new Intl.DateTimeFormat(loc, {
    day: "numeric",
    timeZone: "UTC",
  }).format(fridayDate);
  const sunLabel = new Intl.DateTimeFormat(loc, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(sundayDate);
  return `${copy.subjectPrefix} · ${friDay}–${sunLabel}`;
}

export function renderNewsletterConfirmEmail(
  confirmUrl: string,
  locale: AppLocale
): RenderedEmail {
  const copy = getSurfaceCopy(locale).newsletter.confirmEmail;
  const href = escapeHtml(confirmUrl);

  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f3f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(copy.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f5f3f0" style="background-color:#f5f3f0;">
    <tr>
      <td align="center" style="padding:36px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e7e5e0;">
          <tr>
            <td style="padding:28px 28px 20px;border-bottom:1px solid #eceae4;">
              <span style="font-size:20px;font-weight:700;color:#141418;letter-spacing:-0.3px;">BA Eventos</span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;font-weight:700;color:#141418;">${escapeHtml(copy.heading)}</h1>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#44403c;">${escapeHtml(copy.body)}</p>
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <a href="${href}" style="display:inline-block;padding:13px 26px;background-color:#141418;color:#d0ff36;font-size:15px;font-weight:600;text-decoration:none;border-radius:999px;">${escapeHtml(copy.button)}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#78716c;">${escapeHtml(copy.expiry)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#faf9f7;border-top:1px solid #eceae4;font-size:12px;color:#78716c;">
              ${escapeHtml(copy.footer)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    "BA Eventos",
    "",
    copy.heading,
    "",
    copy.body,
    "",
    `${copy.button}: ${confirmUrl}`,
    "",
    copy.expiry,
    "",
    copy.footer,
  ].join("\n");

  return { subject: copy.subject, html, text };
}

export function renderWeeklyDigestEmail(input: {
  readonly weekFriday: string;
  readonly locale: AppLocale;
  readonly events: ReadonlyArray<NewsletterDigestEvent>;
}): RenderedEmail {
  const { weekFriday, locale, events } = input;
  const copy = getSurfaceCopy(locale).newsletter.digestEmail;
  const subject = formatWeekendSubject(weekFriday, locale);
  const agendaPath =
    locale === "es" ? "/agenda/fin-de-semana" : "/en/things-to-do-this-weekend";
  const agendaUrl = buildNewsletterUtmUrl(agendaPath, weekFriday, locale);

  const cardsHtml = events
    .map((event) => {
      const eventPath =
        locale === "en" ? `/events/${event.id}?lang=en` : `/events/${event.id}`;
      const eventUrl = buildNewsletterUtmUrl(eventPath, weekFriday, locale);
      const when = formatBaDayAndTime(event, locale);
      const place = [event.venueName, event.neighborhood]
        .filter((part): part is string => Boolean(part && part.trim()))
        .join(" · ");
      const admission = formatAdmissionLabel(event, locale);
      const metaParts = [when, place, admission].filter(
        (part): part is string => Boolean(part)
      );
      const summary = truncateSummary(event.summary);

      return `<tr>
  <td style="padding:0 0 18px;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#faf9f7;border:1px solid #e7e5e0;border-radius:12px;">
      <tr>
        <td style="padding:18px 20px;">
          <div style="font-size:12px;line-height:1.4;font-weight:600;color:#57534e;margin:0 0 6px;">${escapeHtml(metaParts.join(" · "))}</div>
          <a href="${escapeHtml(eventUrl)}" style="display:inline-block;font-size:18px;line-height:1.3;font-weight:700;color:#141418;text-decoration:none;margin:0 0 8px;">${escapeHtml(event.name)}</a>
          ${summary ? `<p style="margin:0 0 10px;font-size:14px;line-height:1.55;color:#44403c;">${escapeHtml(summary)}</p>` : ""}
          <a href="${escapeHtml(eventUrl)}" style="font-size:13px;font-weight:600;color:#141418;text-decoration:underline;">${escapeHtml(copy.viewEvent)} →</a>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
    })
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f3f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(copy.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f5f3f0" style="background-color:#f5f3f0;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e7e5e0;">
          <tr>
            <td style="padding:28px 28px 20px;background-color:#141418;color:#f6f6f7;">
              <div style="font-size:11px;letter-spacing:0.08em;font-weight:700;color:#d0ff36;margin:0 0 8px;">${escapeHtml(copy.eyebrow)}</div>
              <h1 style="margin:0;font-size:24px;line-height:1.25;font-weight:700;color:#ffffff;">${escapeHtml(subject)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px 8px;">
              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#44403c;">${escapeHtml(copy.intro)}</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                ${cardsHtml}
              </table>
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 24px;">
                <tr>
                  <td>
                    <a href="${escapeHtml(agendaUrl)}" style="display:inline-block;padding:13px 24px;background-color:#141418;color:#d0ff36;font-size:14px;font-weight:600;text-decoration:none;border-radius:999px;">${escapeHtml(copy.ctaAgenda)} →</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 28px;background-color:#faf9f7;border-top:1px solid #eceae4;font-size:12px;line-height:1.6;color:#78716c;">
              <p style="margin:0 0 10px;">${escapeHtml(copy.legalNotice)}</p>
              <p style="margin:0;">
                <a href="{{{RESEND_UNSUBSCRIBE_URL}}}" style="color:#44403c;text-decoration:underline;">${escapeHtml(copy.unsubscribeLabel)}</a>
                &nbsp;·&nbsp;
                <a href="${SITE_ORIGIN}" style="color:#44403c;text-decoration:underline;">baeventos.com</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const itemsText = events
    .map((event, idx) => {
      const eventPath =
        locale === "en" ? `/events/${event.id}?lang=en` : `/events/${event.id}`;
      const eventUrl = buildNewsletterUtmUrl(eventPath, weekFriday, locale);
      const when = formatBaDayAndTime(event, locale);
      const place = [event.venueName, event.neighborhood]
        .filter((part): part is string => Boolean(part && part.trim()))
        .join(" · ");
      const admission = formatAdmissionLabel(event, locale);
      const meta = [when, place, admission]
        .filter((part): part is string => Boolean(part))
        .join(" · ");
      const summary = truncateSummary(event.summary);
      return [
        `${idx + 1}. ${event.name}`,
        `   ${meta}`,
        ...(summary ? [`   ${summary}`] : []),
        `   ${eventUrl}`,
      ].join("\n");
    })
    .join("\n\n");

  const text = [
    subject,
    "",
    copy.intro,
    "",
    itemsText,
    "",
    `${copy.ctaAgenda}: ${agendaUrl}`,
    "",
    "---",
    copy.legalNotice,
    `${copy.unsubscribeLabel}: {{{RESEND_UNSUBSCRIBE_URL}}}`,
  ].join("\n");

  return { subject, html, text };
}

export interface SampleNewsletterItem {
  readonly meta: string;
  readonly title: string;
  readonly note: string;
}

export function getSampleNewsletterItems(
  locale: AppLocale
): ReadonlyArray<SampleNewsletterItem> {
  if (locale === "es") {
    return [
      {
        meta: "Vie · 21:00 h · Villa Crespo · A la gorra",
        title: "Ciclo de jazz en sala chica",
        note: "Cuarteto acústico en vivo en un espacio íntimo del barrio, sin reserva previa.",
      },
      {
        meta: "Sáb · 19:00 h · San Telmo · Gratis",
        title: "Inauguración de muestra fotográfica",
        note: "Recorrido abierto por una galería independiente con charla breve de los autores.",
      },
      {
        meta: "Dom · 20:00 h · Almagro · $12.000",
        title: "Obra de teatro independiente",
        note: "Función de sala off con dirección local y debate abierto al terminar.",
      },
    ];
  }
  return [
    {
      meta: "Fri · 21:00 · Villa Crespo · Pay what you can",
      title: "Small-room live jazz session",
      note: "Intimate acoustic quartet at a neighborhood cultural venue, walk-ins welcome.",
    },
    {
      meta: "Sat · 19:00 · San Telmo · Free",
      title: "Independent photo exhibition opening",
      note: "Open gallery evening with a short artist walkthrough and courtyard drinks.",
    },
    {
      meta: "Sun · 20:00 · Almagro · ARS 12,000",
      title: "Off-circuit Buenos Aires theater",
      note: "Independent stage production at a small local theater room.",
    },
  ];
}
