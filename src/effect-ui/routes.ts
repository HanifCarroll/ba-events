/* oxlint-disable no-redeclare */
import { Route } from "@effect/ui";
import { Schema } from "effect";

export const LocaleSchema = Schema.Literals(["es", "en"]);
export type AppLocale = typeof LocaleSchema.Type;

export const AppRoute = Route.union({
  Home: Route.make("/", {
    search: {
      lang: Schema.optional(LocaleSchema),
    },
  }),
  Events: Route.make("/events", {
    search: {
      q: Schema.optional(Schema.String),
      lang: Schema.optional(LocaleSchema),
    },
  }),
  EventDetail: Route.make("/events/:id", {
    params: {
      id: Schema.String,
    },
    search: {
      lang: Schema.optional(LocaleSchema),
    },
  }),
  Saved: Route.make("/saved", {
    search: {
      lang: Schema.optional(LocaleSchema),
    },
  }),
  Privacy: Route.make("/privacy", {
    search: {
      lang: Schema.optional(LocaleSchema),
    },
  }),
  NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

export const localeOfRoute = (route: AppRoute): AppLocale =>
  route._tag !== "NotFound" && route.search.lang === "en" ? "en" : "es";

export const searchQueryOfRoute = (route: AppRoute): string =>
  route._tag === "Events" ? (route.search.q ?? "") : "";
