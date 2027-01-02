import { normalizeEvidenceSpelling } from "#shared/lib/utils/normalize-text.ts";

export const normalizeEvidenceText = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();

// A dotted number with a possible month still needs clock context.
const explicitMinutes = (
  separator: string | undefined,
  minute: string | undefined
) =>
  separator === ":" ||
  (separator === "." && (minute === "00" || Number(minute) > 12));

const months = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
const shortMonths = months.map((month) => month.slice(0, 3)).join("|");
const namedMonth = months
  .map((month) => `${month.slice(0, 3)}(?:${month.slice(3)})?`)
  .join("|");
const monthCues = `${namedMonth}|sept|set(?:iembre)?`;
export const ENGLISH_MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const clockDateMonths = `${monthCues}|${ENGLISH_MONTHS.join("|")}`;
export const SPANISH_WEEKDAYS =
  "lun(?:es)?|mar(?:tes)?|mie(?:r(?:c(?:oles)?)?)?|jue(?:v(?:es)?)?|vie(?:r(?:nes)?)?|sab(?:ado)?|dom(?:ingo)?";
const shortWeekdays = "lun|mar|mie(?:r(?:c)?)?|juev?|vier?|sab|dom";
const dayPrefix = new RegExp(
  String.raw`\b(?:(?:el|dia|al|del|${SPANISH_WEEKDAYS}|${clockDateMonths})[,:]?|(?:${shortWeekdays}|${shortMonths}|sept|set)\.)(?: el)?$`
);
const completedDatePrefix = new RegExp(
  String.raw`\b\d{1,2} (?:de )?(?:${monthCues}) *[,:]$`
);
const dayNumber = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const weekday = SPANISH_WEEKDAYS.replace("mie", "mi[eé]").replace(
  "sab",
  "s[aá]b"
);
const horizontal = String.raw`[ \t\u00a0\u202f]`;
const clockEnd = String.raw`(?![\p{L}\d]|[.:]\d)`;
// Don't join the last number of a date to the following hour (`Lunes 23 21 hs`, `23/11 21 hs`).
const afterCalendarCue = String.raw`(?<!(?<!\p{L})(?:el|d[ií]a|al|del|${weekday}|${clockDateMonths})[.,:]?${horizontal}+(?:el${horizontal}+)?\d{1,2})`;
const afterDatePart = String.raw`(?<!\d${horizontal}*[./-]${horizontal}*\d{1,2})`;
const unitMinutes = String.raw`(?=[0-5]\d${horizontal}*h(?:s|rs)?\b${clockEnd})`;
const spacedMinutes = String.raw`${afterCalendarCue}${afterDatePart}(?<spaced>${horizontal}+)${unitMinutes}`;
const clockMinutes = String.raw`(?:(?<separator>[:.]|(?<=\d{2}),${unitMinutes}|${spacedMinutes})(?<minute>[0-5]\d))?`;
const clockSuffix = String.raw`(?:${horizontal}*(?<suffix>[ap]\.?${horizontal}*m\b\.?|(?:horas|hs?)\b)|(?<listHrs>${horizontal}*hrs\b))?`;
const makeClock = (hourTail: string) =>
  new RegExp(
    String.raw`(?:(?<introduced>(?<![\p{L}\d])(?:a las? |(?<from>desde|a${horizontal}+partir${horizontal}+de)${horizontal}+las${horizontal}+))|` +
      String.raw`(?<delimiter>(?<=\p{L})${horizontal}*:[ \t\r\n\u00a0\u202f]*))?(?<![\p{L}\d])(?<!\d[.:])(?<hour>[01]?\d|2[0-4])` +
      hourTail +
      clockEnd,
    "giu"
  );
const plainClock = makeClock(clockMinutes + clockSuffix);
const clockWithDottedUnit = makeClock(
  String.raw`(?:\.(?<dottedUnit>h(?:rs|s)?)\b|${clockMinutes}${clockSuffix})`
);
const numberAfterHour = new RegExp(
  String.raw`^(?:${horizontal}*/${horizontal}*|${horizontal}+)\d`,
  "u"
);
const datedRangePrefix = new RegExp(
  String.raw`(?<![\p{L}\d./-])(?:${dayNumber}\s*/\s*(?:0?[1-9]|1[0-2])(?:/\d{2}(?:\d{2})?)?|${dayNumber}\s+(?:de\s+)?(?:${monthCues})|(?:${weekday})\.?\s+(?:el\s+)?${dayNumber})(?:\s*[,;:]\s*|\s+)de\s+$`,
  "iu"
);
const currency = String.raw`\p{Sc}|\b(?:ars|usd|u\$s|pesos?|dolar(?:es)?)\b`;
const nonClockPrefix = new RegExp(
  String.raw`(?:${currency}|\b(?:precios?|costos?|tarifas?|duran?|duracion)(?: (?:estimad[ao]|aproximad[ao]|aproximadamente))? *[:=]?(?: (?:de|desde|entre)(?: las?)?)?)$`,
  "u"
);
const currencyTail = String.raw`^(?:\( *)?(?:en )?(?:${currency})`;
const currencySuffix = new RegExp(currencyTail, "u");
const currencyWithoutAmount = new RegExp(
  String.raw`${currencyTail}(?! *\d)`,
  "u"
);
const dottedNumberPrefix = new RegExp(
  String.raw`(?:\b(?:${clockDateMonths})\.|\d,|\d${horizontal}*/${horizontal}*|\b\d{4}-\d{1,2}-|\+${horizontal}*)$`,
  "iu"
);
const durationSuffix = /^\.? *de duracion\b/u;
const relativeDurationPrefix = /\b(?:de|en|con|hasta|las ultimas)$/u;
const advanceNoticePrefix = /\b(?:anticipacion|antelacion)(?: minima)? de$/u;
const relativeDurationSuffix =
  /^\.? *(?:antes\b|despues\b|de (?:anticipacion|antelacion)\b|previ[oa]s? a(?:l)?\b)/u;
// A period can abbreviate the unit. "Después" still needs context to distinguish a new sentence.
const dottedDurationSuffix =
  /^\. *(?:(?:antes|previ[oa]s?)\b|despues\b(?=$|[.!?)]|,? (?:del?|al?|en|con|para|por)\b)|de (?:anticipacion|antelacion)\b)/u;
const ageCutoff = /\b(?:mayor|menor)(?:es)? de$/u;

const captionDecoration =
  /(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[ \t])*$/u;

function clockLexemes(
  source: string,
  caption: boolean,
  allowPrintedMidnight: boolean,
  allowDottedHourUnit: boolean
) {
  const clock = allowDottedHourUnit ? clockWithDottedUnit : plainClock;
  return [...source.matchAll(clock)].flatMap(({ 0: token, index, groups }) => {
    if (!groups) return [];
    const {
      introduced,
      from,
      delimiter,
      hour,
      separator,
      minute,
      spaced,
      dottedUnit,
    } = groups;
    const start = index + (introduced ?? delimiter ?? "").length;
    const markedMinutes = spaced || separator === ",";
    const rawBefore = source.slice(Math.max(0, start - 80), start);
    const rawLineBefore = normalizeEvidenceText(
      (rawBefore.split(/[\r\n]/u).at(-1) ?? "").replace(
        caption ? captionDecoration : /$^/,
        ""
      )
    );
    const compactCaptionHrs =
      caption &&
      !separator &&
      !!groups.listHrs &&
      !/^\s/u.test(groups.listHrs) &&
      !/(?:\+|\d *[.–—/-])$/u.test(rawLineBefore);
    const suffix =
      dottedUnit ??
      groups.suffix ??
      (markedMinutes || compactCaptionHrs ? groups.listHrs?.trim() : undefined);
    // Without a required unit, `hrs` on its own only marks a list or caption range.
    const listHrs =
      markedMinutes || compactCaptionHrs ? undefined : groups.listHrs;
    const listEvidenceEnd = index + token.length;
    const end = listEvidenceEnd - (listHrs?.length ?? 0);
    const before = source.slice(Math.max(0, start - 80), start);
    // Context labels are local to the number and cannot extend onto another line.
    const linePrefix = before.split(/[\r\n]/u).at(-1) ?? "";
    const stripDecoration = (text: string) =>
      caption ? text.replace(captionDecoration, "") : text;
    const prefix = normalizeEvidenceText(stripDecoration(linePrefix));
    const beforeWords = normalizeEvidenceText(stripDecoration(before));
    const opener = /(?<![\p{L}\p{N}_])(?:de|desde)(?: (las?))?$/u.exec(
      beforeWords
    );
    const dottedClosingClock =
      dottedUnit && /\bhasta(?: las?)?(?: *:)?$/u.test(beforeWords);
    const after = source.slice(end);
    const afterListMarker = listHrs ? after.slice(listHrs.length) : after;
    const tail = normalizeEvidenceText(
      dottedUnit
        ? after.replace(/^(\.)?\s+/u, "$1 ").slice(0, 80)
        : after.slice(0, 80).split(/[\r\n]/u, 1)[0]
    );
    const listDuration =
      listHrs &&
      durationSuffix.test(
        normalizeEvidenceText(
          afterListMarker.slice(0, 80).split(/[\r\n]/u, 1)[0]
        )
      );
    const period = suffix?.[0].toLowerCase();
    const meridiem = period === "a" || period === "p";
    const hourUnit = period === "h";
    // A trailing price can qualify a bare number, not a clock with its own time marker.
    const nonClock =
      nonClockPrefix.test(prefix) ||
      durationSuffix.test(tail) ||
      (hourUnit &&
        (advanceNoticePrefix.test(prefix) ||
          dottedDurationSuffix.test(tail) ||
          ((compactCaptionHrs || !tail.startsWith(".")) &&
            relativeDurationSuffix.test(tail)))) ||
      ((compactCaptionHrs || (dottedUnit && !dottedClosingClock)) &&
        relativeDurationPrefix.test(prefix)) ||
      (!!dottedUnit &&
        (hour === "24" ||
          dottedNumberPrefix.test(linePrefix) ||
          currencyWithoutAmount.test(tail))) ||
      (!separator && !suffix && ageCutoff.test(prefix)) ||
      (!hourUnit &&
        !meridiem &&
        separator !== ":" &&
        currencySuffix.test(tail));
    const dateFragmentOrRating = /(?:\+|\d *[.–—-])$/.test(prefix);
    const slashPrefix = /\d *\/$/.test(prefix);
    const listOnly =
      /\d\/$/.test(before) ||
      /^\/\d/.test(after) ||
      (!!listHrs && !/^\s/u.test(listHrs));
    const hasDayPrefix =
      dayPrefix.test(prefix) && !completedDatePrefix.test(prefix);
    // A bare field value ("Puertas:21") needs a delimiter, not a particular label.
    const bareAfterColon =
      !!delimiter &&
      !separator &&
      !suffix &&
      /^[ \t\u00a0\u202f]*(?:$|[\r\n.,;|/!?()])/u.test(after);
    const hours = Number(hour);
    const twelveHour = meridiem && hours >= 1 && hours <= 12;
    const redundantMeridiem =
      (period === "p" && hours >= 13 && hours < 24) ||
      (period === "a" && hours === 0);
    // Reject a suspect marker locally, without disqualifying a neighboring clock.
    const validStart =
      (!meridiem && hours < 24) ||
      twelveHour ||
      (redundantMeridiem &&
        !dottedNumberPrefix.test(linePrefix) &&
        !ageCutoff.test(prefix) &&
        !currencyWithoutAmount.test(tail) &&
        !advanceNoticePrefix.test(prefix) &&
        !relativeDurationSuffix.test(tail));
    const localHour = twelveHour
      ? (hours % 12) + (period === "p" ? 12 : 0)
      : hours;
    const bareHour = !separator && !suffix;
    const bareFromHour =
      !!from && bareHour && !listHrs && !numberAfterHour.test(after);
    const minutes = explicitMinutes(separator, minute);
    const datedPrefix = bareHour && opener && datedRangePrefix.exec(linePrefix);
    const validEnd = hours < 24 || !minute || minute === "00";
    const printedMidnight =
      allowPrintedMidnight &&
      hours === 24 &&
      /^24(?:[ \t]+hs?|:00)$/iu.test(source.slice(start, listEvidenceEnd)) &&
      !relativeDurationPrefix.test(prefix) &&
      !relativeDurationSuffix.test(tail);
    return [
      {
        start,
        end,
        bareAfterColon,
        nonClock,
        meridiem,
        redundantMeridiem,
        hasDayPrefix,
        opensRange: !!opener,
        opensWithArticle: !!opener?.[1],
        listOnly,
        listEvidenceEnd,
        fromStart: bareFromHour ? index : undefined,
        time: `${String(localHour).padStart(2, "0")}:${minute ?? "00"}`,
        standalone:
          printedMidnight ||
          (validStart &&
            !dottedClosingClock &&
            Boolean(
              suffix ||
              (introduced && !from) ||
              bareFromHour ||
              minutes ||
              bareAfterColon
            )),
        sharedStart:
          validStart && bareHour && !dateFragmentOrRating && !slashPrefix,
        sharedEnd: !meridiem && (hourUnit || separator === ":") && validEnd,
        sharedHrs: !!listHrs && !listDuration && validEnd,
        listHour:
          validStart &&
          bareHour &&
          !dateFragmentOrRating &&
          !hasDayPrefix &&
          !opener,
        listAnchor:
          validStart &&
          !meridiem &&
          !/^\/\d/.test(afterListMarker) &&
          !listDuration &&
          (hourUnit || minutes || !!listHrs),
        possibleSlashMonth: slashPrefix && hours >= 1 && hours <= 12,
        datedStart: datedPrefix ? start - datedPrefix[0].length : undefined,
        bareRangeEnd:
          bareHour &&
          !introduced &&
          /^[ \t\u00a0\u202f]*(?:$|[\r\n;|!?)]|[.,](?!\d))/u.test(after),
      },
    ];
  });
}

export function* clockTokens(
  source: string,
  caption = false,
  allowPrintedMidnight = caption,
  allowDottedHourUnit = false
) {
  const tokens = clockLexemes(
    source,
    caption,
    allowPrintedMidnight,
    allowDottedHourUnit
  );
  const gaps = tokens
    .slice(1)
    .map((right, index) =>
      source.slice(tokens[index].end, right.start).trim().toLowerCase()
    );
  const listNeighbor = (
    gap: string | undefined,
    token?: (typeof tokens)[number]
  ) =>
    token &&
    /^(?:[,;|&+]|y|o|e|u)$/u.test(gap ?? "") &&
    // A redundant marker must not turn a neighboring compact range into a list.
    !token.redundantMeridiem &&
    (token.standalone || (token.listHour && !token.possibleSlashMonth));
  const ranges = tokens.map((left, index) => {
    const right = tokens[index + 1];
    if (!right) return undefined;
    const gap = gaps[index];
    // Two ascending whole hours with a shared h/hs are a range only when the slash is compact.
    if (
      gap === "/" &&
      left.end === left.start + 2 &&
      right.start === left.end + 1 &&
      left.sharedStart &&
      gaps[index - 1] !== "/" &&
      gaps[index + 1] !== "/" &&
      left.time < right.time &&
      /^\d{2}[ \t\u00a0\u202f]*hs?$/iu.test(
        source.slice(right.start, right.end)
      ) &&
      !listNeighbor(gaps[index - 1], tokens[index - 1]) &&
      !listNeighbor(gaps[index + 1], tokens[index + 2])
    ) {
      return left.nonClock || right.nonClock ? "non-clock" : "slash-clock";
    }
    if (left.listOnly || right.listOnly) return undefined;
    // `a la(s)` and `hasta la(s)` mark a closing clock only in an explicitly opened span.
    const articleJoin = left.opensRange && /^(?:a|hasta)\s+las?$/u.test(gap);
    const wordJoin = gap === "a" || gap === "hasta" || articleJoin;
    const dashJoin = gap === "-" || gap === "–";
    if (!wordJoin && !dashJoin) return undefined;
    const bareStart = left.sharedStart && (wordJoin || !left.hasDayPrefix);
    // A caption's explicit opener lets a spaced `hrs` establish the range, not a standalone clock.
    const captionHrs =
      caption &&
      wordJoin &&
      left.opensRange &&
      right.sharedHrs &&
      !right.sharedEnd;
    const rightClock =
      right.standalone ||
      right.sharedEnd ||
      captionHrs ||
      (articleJoin && right.sharedStart);
    const openedWordRange = wordJoin && left.opensRange && rightClock;
    if (left.nonClock || right.nonClock) return "non-clock";
    if (
      gap === "a" &&
      bareStart &&
      left.datedStart !== undefined &&
      right.bareRangeEnd
    )
      return "dated-clock";
    if (captionHrs && (bareStart || left.standalone)) return "caption-hrs";
    if (
      (left.standalone && rightClock) ||
      (bareStart &&
        (right.sharedEnd ||
          (openedWordRange && left.opensWithArticle && !right.meridiem)))
    )
      return "clock";
    if (openedWordRange || (bareStart && right.standalone && right.meridiem))
      return "closing-only";
    return undefined;
  });
  const listEnds: (number | undefined)[] = [];
  for (let index = tokens.length - 2; index >= 0; index--) {
    const left = tokens[index],
      right = tokens[index + 1],
      gap = gaps[index];
    if (
      ranges[index] === "slash-clock" ||
      !/^(?:y|,|\/)$/u.test(gap) ||
      !left.listHour ||
      left.nonClock ||
      right.nonClock
    )
      continue;
    // Don't borrow across a range endpoint or turn a date before a comma into a clock list.
    if (
      ranges[index - 1] ||
      /^(?:a|hasta)$/u.test(gaps[index - 1] ?? "") ||
      (left.possibleSlashMonth && gap !== "/")
    )
      continue;
    const anchor =
      right.listAnchor && !ranges[index + 1] ? index + 1 : listEnds[index + 1];
    if (anchor === undefined) continue;
    listEnds[index] = anchor;
    listEnds[anchor] = anchor;
  }
  for (const [
    index,
    {
      start,
      end,
      time,
      standalone,
      bareAfterColon,
      nonClock,
      listOnly,
      datedStart,
      fromStart,
      listEvidenceEnd,
    },
  ] of tokens.entries()) {
    const previousRange = ranges[index - 1],
      range = ranges[index],
      listEnd = listEnds[index];
    const slashRangeEnd = previousRange === "slash-clock";
    if (
      nonClock ||
      previousRange === "non-clock" ||
      range === "non-clock" ||
      (listOnly &&
        listEnd === undefined &&
        range !== "slash-clock" &&
        !slashRangeEnd)
    )
      continue;
    const borrowsEnd =
      range === "dated-clock" ||
      range === "slash-clock" ||
      (!standalone && (range === "clock" || range === "caption-hrs"));
    const closesRange = !!previousRange;
    if (
      !standalone &&
      !borrowsEnd &&
      listEnd === undefined &&
      !slashRangeEnd &&
      previousRange !== "dated-clock" &&
      previousRange !== "caption-hrs"
    )
      continue;
    const evidenceStart =
      (range === "dated-clock" ? datedStart : fromStart) ?? start;
    const clockEnd =
      listEnd === index || previousRange === "caption-hrs"
        ? listEvidenceEnd
        : end;
    const evidenceEnd = borrowsEnd
      ? range === "caption-hrs"
        ? tokens[index + 1].listEvidenceEnd
        : tokens[index + 1].end
      : !standalone && listEnd !== undefined
        ? tokens[listEnd].listEvidenceEnd
        : clockEnd;
    yield {
      start,
      end: clockEnd,
      time,
      evidenceStart,
      evidenceEnd,
      bareAfterColon,
      closesRange,
      slashRangeEnd,
    };
  }
}

/** Match clocks in the source first so a quote cannot cut the minutes, unit or meridiem. */
export function citesClock(
  excerpt: string,
  time: string,
  source = excerpt,
  count = 1,
  sourceKind: "plain" | "caption" | "flyer" = "plain",
  closingClocks?: (text: string) => readonly { start: number; end: number }[]
): boolean {
  if (!excerpt) return false;
  const caption = sourceKind === "caption";
  const text = caption ? normalizeEvidenceSpelling(source) : source;
  const quote = !caption
    ? excerpt
    : excerpt === source
      ? text
      : normalizeEvidenceSpelling(excerpt);
  const value = caption ? normalizeEvidenceSpelling(time) : time;
  const closing = closingClocks?.(text);
  const matching = [
    ...clockTokens(text, caption, caption, sourceKind !== "plain"),
  ].filter(
    (token) =>
      token.time === value &&
      !token.closesRange &&
      !closing?.some(
        ({ start, end }) => token.start === start && token.end === end
      )
  );
  // Find the exact quote before mapping its position into the normalized text.
  for (
    let index = source.indexOf(excerpt);
    index !== -1;
    index = source.indexOf(excerpt, index + 1)
  ) {
    const start =
      text === source
        ? index
        : normalizeEvidenceSpelling(source.slice(0, index)).length;
    if (
      text.startsWith(quote, start) &&
      matching.filter(
        (token) =>
          token.evidenceStart >= start &&
          token.evidenceEnd <= start + quote.length
      ).length >= count
    )
      return true;
  }
  return false;
}

const calendarDate = new RegExp(
  String.raw`(?<![\p{L}\d])(?<!\d[./-])(?:` +
    String.raw`(?<isoYear>\d{4})-(?<isoMonth>\d{2})-(?<isoDay>\d{2})|(?<day>\d{1,2})(?:(?<sep>[./])(?<month>\d{1,2})(?:\k<sep>(?<year>\d{4}))?| +(?:de +)?(?<monthName>${namedMonth})(?: +(?:de(?:l)? +)?(?<namedYear>\d{4}))?))(?![\p{L}\d]|[./-]\d)`,
  "gu"
);

/** Check that the quote contains the local date and a separate clock, not sale wording. */
export function citesDateAndClock(
  excerpt: string,
  date: string,
  time: string
): boolean {
  const text = excerpt.toLowerCase();
  const [year, month, day] = date.split("-").map(Number);
  return [...text.matchAll(calendarDate)].some(
    ({ 0: token, index, groups }) => {
      if (!groups) return false;
      const {
        isoYear,
        isoMonth,
        isoDay,
        day: numericDay,
        month: numericMonth,
        year: numericYear,
        monthName,
        namedYear,
      } = groups;
      const statedYear = isoYear ?? numericYear ?? namedYear;
      const statedMonth = monthName
        ? months.findIndex((value) => value.startsWith(monthName)) + 1
        : Number(isoMonth ?? numericMonth);
      // Removing the date must not join two numbers across it into a clock range.
      return (
        Number(isoDay ?? numericDay) === day &&
        statedMonth === month &&
        (!statedYear || Number(statedYear) === year) &&
        citesClock(
          `${text.slice(0, index)}\n#\n${text.slice(index + token.length)}`,
          time
        )
      );
    }
  );
}
