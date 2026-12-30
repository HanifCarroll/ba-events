import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

type IconSvg = <M>(h: Html.H<M>, className?: string) => View.Content<M>;

function svgChildren<M>(
  h: Html.H<M>,
  className: string,
  children: ReadonlyArray<View.Content<M>>,
  filled = false
): View.Content<M> {
  return h.svg
    .class(className)
    .attrs({
      viewBox: "0 0 24 24",
      fill: filled ? "currentColor" : "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(...children);
}

function svgIcon<M>(
  h: Html.H<M>,
  className: string,
  paths: ReadonlyArray<string>,
  filled = false
): View.Content<M> {
  return svgChildren(
    h,
    className,
    paths.map((d) => h.path.attr("d", d)),
    filled
  );
}

export const IconMenu: IconSvg = (h, cls = "size-5") =>
  svgIcon(h, cls, ["M4 12h16", "M4 6h16", "M4 18h16"]);

export const IconX: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M18 6 6 18", "M6 6l12 12"]);

export const IconSearch: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.circle.attrs({ cx: "11", cy: "11", r: "8" }),
      h.path.attr("d", "m21 21-4.3-4.3")
    );

export const IconArrowUp: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m5 12 7-7 7 7", "M12 19V5"]);

export const IconArrowLeft: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m12 19-7-7 7-7", "M19 12H5"]);

export const IconArrowRight: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M5 12h14", "m12 5 7 7-7 7"]);

export const IconArrowUpRight: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M7 7h10v10", "M7 17 17 7"]);

export const IconExternalLink: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M15 3h6v6",
    "M10 14 21 3",
    "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  ]);

export const IconMessageSquare: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  ]);

export const IconMessageCircle: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M7.9 20A9 9 0 1 0 4 16.1L2 22Z"]);

export const IconSend: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
    "m21.854 2.147-10.94 10.939",
  ]);

export const IconCamera: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr(
        "d",
        "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"
      ),
      h.circle.attrs({ cx: "12", cy: "13", r: "3" })
    );

export const IconBookmark: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"]);

export const IconSettings: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr(
        "d",
        "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
      ),
      h.circle.attrs({ cx: "12", cy: "12", r: "3" })
    );

export const IconLogIn: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4",
    "m10 17 5-5-5-5",
    "M15 12H3",
  ]);

export const IconLogOut: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",
    "m16 17 5-5-5-5",
    "M21 12H9",
  ]);

export const IconHome: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8",
    "M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  ]);

export const IconCalendar: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr("d", "M8 2v4"),
      h.path.attr("d", "M16 2v4"),
      h.rect.attrs({ width: "18", height: "18", x: "3", y: "4", rx: "2" }),
      h.path.attr("d", "M3 10h18")
    );

export const IconTicket: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z",
    "M13 5v2",
    "M13 17v2",
    "M13 11v2",
  ]);

export const IconMapPin: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr(
        "d",
        "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"
      ),
      h.circle.attrs({ cx: "12", cy: "10", r: "3" })
    );

export const IconHeart = <M>(
  h: Html.H<M>,
  cls = "size-4",
  filled = false
): View.Content<M> =>
  svgIcon(
    h,
    cls,
    [
      "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",
    ],
    filled
  );

export const IconShare2: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.circle.attrs({ cx: "18", cy: "5", r: "3" }),
      h.circle.attrs({ cx: "6", cy: "12", r: "3" }),
      h.circle.attrs({ cx: "18", cy: "19", r: "3" }),
      h.line.attrs({ x1: "8.59", x2: "15.42", y1: "13.51", y2: "17.49" }),
      h.line.attrs({ x1: "15.41", x2: "8.59", y1: "6.51", y2: "10.49" })
    );

export const IconCheck: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M20 6 9 17l-5-5"]);

export const IconCheckCircle: IconSvg = (h, cls = "size-5") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
      h.path.attr("d", "m9 12 2 2 4-4")
    );

export const IconCopy: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.rect.attrs({
        width: "14",
        height: "14",
        x: "8",
        y: "8",
        rx: "2",
        ry: "2",
      }),
      h.path.attr(
        "d",
        "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
      )
    );

export const IconChevronDown: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m6 9 6 6 6-6"]);

export const IconChevronRight: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m9 18 6-6-6-6"]);

export const IconShieldCheck: IconSvg = (h, cls = "size-5") =>
  svgIcon(h, cls, [
    "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    "m9 12 2 2 4-4",
  ]);

export const IconPlay: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M6 4 20 12 6 20Z"], true);

export const IconPause: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M10 4H6v16h4V4z", "M18 4h-4v16h4V4z"], true);

export const IconUsersRound: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr("d", "M18 21a8 8 0 0 0-16 0"),
      h.circle.attrs({ cx: "10", cy: "8", r: "5" }),
      h.path.attr("d", "M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3")
    );

export const IconMic: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr("d", "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"),
      h.path.attr("d", "M19 10v2a7 7 0 0 1-14 0v-2"),
      h.line.attrs({ x1: "12", x2: "12", y1: "19", y2: "22" })
    );

export const IconDownload: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
    "m7 10 5 5 5-5",
    "M12 15V3",
  ]);

export const IconSparkles: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
  ]);

export const IconInfo: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
      h.path.attr("d", "M12 16v-4"),
      h.path.attr("d", "M12 8h.01")
    );

export const IconClock: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
      h.polyline.attrs({ points: "12 6 12 12 16 14" })
    );

export const IconThumbsUp: IconSvg = (h, cls = "size-3.5") =>
  svgIcon(h, cls, [
    "M7 10v12",
    "M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z",
  ]);

export const IconThumbsDown: IconSvg = (h, cls = "size-3.5") =>
  svgIcon(h, cls, [
    "M17 14V2",
    "M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z",
  ]);

export const IconNavigation: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["m3 11 19-9-9 19-2-8-8-2z"]);

export const IconRotateCw: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8",
    "M21 3v5h-5",
  ]);

export const IconPlus: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M5 12h14", "M12 5v14"]);

export const IconTrash2: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M3 6h18",
    "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6",
    "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",
    "M10 11v6",
    "M14 11v6",
  ]);

export const IconMusic: IconSvg = (h, cls = "size-4") =>
  h.svg
    .class(cls)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr("d", "M9 18V5l12-2v13"),
      h.circle.attrs({ cx: "6", cy: "18", r: "3" }),
      h.circle.attrs({ cx: "18", cy: "16", r: "3" })
    );

export const IconMoon: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"]);

export const IconList: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "M3 12h.01",
    "M3 18h.01",
    "M3 6h.01",
    "M8 12h13",
    "M8 18h13",
    "M8 6h13",
  ]);

export const IconGlobe: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
    h.path.attr("d", "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"),
    h.path.attr("d", "M2 12h20"),
  ]);

export const IconAtSign: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.circle.attrs({ cx: "12", cy: "12", r: "4" }),
    h.path.attr("d", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"),
  ]);

export const IconSquare: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.rect.attrs({ width: "18", height: "18", x: "3", y: "3", rx: "2" }),
  ]);

export const IconUser: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.path.attr("d", "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"),
    h.circle.attrs({ cx: "12", cy: "7", r: "4" }),
  ]);

export const IconMail: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.rect.attrs({ width: "20", height: "16", x: "2", y: "4", rx: "2" }),
    h.path.attr("d", "m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"),
  ]);

export const IconAlertTriangle: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, [
    "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
    "M12 9v4",
    "M12 17h.01",
  ]);

export const IconCheckCircle2: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
    h.path.attr("d", "m9 12 2 2 4-4"),
  ]);

export const IconXCircle: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.circle.attrs({ cx: "12", cy: "12", r: "10" }),
    h.path.attr("d", "m15 9-6 6"),
    h.path.attr("d", "m9 9 6 6"),
  ]);

export const IconFlag: IconSvg = (h, cls = "size-4") =>
  svgChildren(h, cls, [
    h.path.attr(
      "d",
      "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"
    ),
    h.line.attrs({ x1: "4", x2: "4", y1: "22", y2: "15" }),
  ]);

export const IconMaximize2: IconSvg = (h, cls = "size-4") =>
  svgIcon(h, cls, ["M15 3h6v6", "m21 3-7 7", "m3 21 7-7", "M9 21H3v-6"]);
