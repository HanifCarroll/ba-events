import { Query } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  CompactEventSchema,
  HappeningSoonResponseSchema,
  type CompactEvent,
} from "../api/BaEventosApi.ts";

export class CatalogUnavailableError extends Schema.TaggedError<
  CatalogUnavailableError,
  { readonly brand: unique symbol }
>()("CatalogUnavailableError", { message: Schema.String }) {}

export interface CatalogFeedService {
  readonly happeningSoon: Effect.Effect<
    ReadonlyArray<CompactEvent>,
    CatalogUnavailableError
  >;
}

const SAMPLE_EVENTS: ReadonlyArray<CompactEvent> = [
  {
    id: "ba-sample-malba",
    title: "Noche de Museos en MALBA",
    venueName: "MALBA",
    neighborhood: "Palermo",
    startsAt: "2026-12-12T20:00:00.000Z",
    category: "arte",
    isFree: true,
    artworkUrl: null,
  },
  {
    id: "ba-sample-konex",
    title: "La Bomba de Tiempo",
    venueName: "Ciudad Cultural Konex",
    neighborhood: "Abasto",
    startsAt: "2026-12-12T22:00:00.000Z",
    category: "musica",
    isFree: false,
    artworkUrl: null,
  },
];

export class CatalogFeed extends Context.Service<
  CatalogFeed,
  CatalogFeedService
>()("@baeventos/CatalogFeed") {
  static readonly layerSample: Layer.Layer<CatalogFeed> = Layer.succeed(
    CatalogFeed,
    CatalogFeed.of({
      happeningSoon: Effect.succeed(SAMPLE_EVENTS),
    })
  );

  static readonly layerHttp: Layer.Layer<
    CatalogFeed,
    never,
    HttpClient.HttpClient
  > = Layer.effect(
    CatalogFeed,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      return CatalogFeed.of({
        happeningSoon: client.get("/api/events/happening-soon").pipe(
          Effect.flatMap(
            HttpClientResponse.schemaBodyJson(HappeningSoonResponseSchema)
          ),
          Effect.map((response) => response.data),
          Effect.mapError(
            () =>
              new CatalogUnavailableError({
                message: "Unable to load events feed",
              })
          ),
          Effect.withSpan("CatalogFeed.happeningSoon")
        ),
      });
    })
  );
}

export class HappeningSoonQuery extends Query.Service<HappeningSoonQuery>()(
  "ba-events/HappeningSoon",
  {
    args: {},
    success: Schema.Array(CompactEventSchema),
    error: CatalogUnavailableError,
    staleTime: "1 minute",
  }
) {
  static readonly layer = this.toLayer(
    CatalogFeed.useSync((feed) => () => feed.happeningSoon)
  );
}
