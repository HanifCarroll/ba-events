import type { CheerioAPI } from "cheerio/slim";
import { formatInTimeZone } from "date-fns-tz";
import { Option, Schema } from "effect";

import { citesClock, normalizeEvidenceText } from "./clock-evidence.ts";

const HOST = "entradas.cckonex.org";
const ZONE = "America/Argentina/Buenos_Aires";
const line = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(255),
  Schema.isPattern(/^[^<>\r\n\u2028\u2029]+$/u)
);
const id = Schema.Int.check(Schema.isGreaterThan(0));
const utcMinute = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:00Z$/u)
);
const appConfig = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ hostname: Schema.Literal(HOST) }))
);
const bootstrapData = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.Struct({
        summary: Schema.Struct({ model: Schema.Literal("event"), id }),
        data: Schema.Struct({
          id,
          name: line,
          url: Schema.Literal(HOST),
          link: line,
          eventType: Schema.Literal("SIMPLE"),
          salesStatus: Schema.Literal("IN_SALE"),
          hasShows: Schema.Literal(true),
          onSale: Schema.Literal(true),
          queueEnabled: Schema.optionalKey(Schema.Literal(false)),
          selectionType: Schema.Struct({
            type: Schema.Literal("MultiProductSelection"),
          }),
          shows: Schema.Tuple([
            Schema.Struct({
              id,
              name: line,
              doorTime: utcMinute,
              startDate: utcMinute,
              startDateFormat: line,
              available: Schema.Literal(true),
            }),
          ]),
        }),
      }),
    })
  )
);

// Match the complete Crowder init script. The two arguments are single-line JSON, never evaluated.
const BOOTSTRAP =
  /^\s*\(function\(\) \{\s*var App = window\.App = new \(require\('app\/app'\)\)\(([^\r\n]+)\);\s*App\.bootstrapData\(([^\r\n]+)\);\s*App\.start\(\);\s*\}\)\(\);\s*$/u;
const MAX_SCRIPT = 128 * 1024;
const LABEL_CLOCKS =
  / (?:-|\|) puerta (\d{1,2}(?::[0-5]\d)? hs?) (?:-|\|) show (\d{1,2}(?::[0-5]\d)? hs?)$/u;

export type KonexPerformance = {
  text: string;
  title: string;
  date: string;
  time: string;
  doorsTime: string;
};

/** Read only the model feeding Konex's single-performance admission picker. */
export function readKonexPicker(
  $: CheerioAPI,
  final: URL,
  requested: URL
): KonexPerformance | undefined {
  const slug = /^\/event\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/u.exec(
    final.pathname
  )?.[1];
  if (
    !slug ||
    final.origin !== `https://${HOST}` ||
    requested.origin !== final.origin ||
    requested.pathname !== final.pathname ||
    final.search ||
    requested.search ||
    $("body#Event div#picker").length !== 1
  )
    return;

  const scripts = $("body#Event")
    .children(
      "script:not([src], [nomodule]):not([type]), script:not([src], [nomodule])[type='text/javascript']"
    )
    .toArray()
    .flatMap((element) => {
      const script = $(element).text();
      const match = script.length <= MAX_SCRIPT && BOOTSTRAP.exec(script);
      return match ? [match] : [];
    });
  if (scripts.length !== 1) return;
  const [, config, payload] = scripts[0];
  if (Option.isNone(appConfig(config))) return;
  const decoded = bootstrapData(payload);
  if (Option.isNone(decoded)) return;
  const { summary, data } = decoded.value.model;
  if (summary.id !== data.id || data.link !== slug) return;

  const [show] = data.shows;
  const start = new Date(show.startDate);
  const doors = new Date(show.doorTime);
  if (
    !Number.isFinite(+start) ||
    !Number.isFinite(+doors) ||
    start.toISOString() !== show.startDate.replace("Z", ".000Z") ||
    doors.toISOString() !== show.doorTime.replace("Z", ".000Z") ||
    doors > start ||
    formatInTimeZone(start, ZONE, "dd/MM/yyyy HH:mm") !== show.startDateFormat
  )
    return;
  const date = formatInTimeZone(start, ZONE, "yyyy-MM-dd");
  if (formatInTimeZone(doors, ZONE, "yyyy-MM-dd") !== date) return;
  const time = formatInTimeZone(start, ZONE, "HH:mm");
  const doorsTime = formatInTimeZone(doors, ZONE, "HH:mm");
  // The visible label must agree with the two timestamp roles, not just contain both numbers.
  const labels = LABEL_CLOCKS.exec(normalizeEvidenceText(show.name));
  if (
    !labels ||
    !citesClock(labels[1], doorsTime) ||
    !citesClock(labels[2], time)
  )
    return;
  return { text: show.name, title: data.name, date, time, doorsTime };
}
