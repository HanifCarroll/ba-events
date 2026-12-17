import type {
  R2Bucket,
  R2Object,
  R2ObjectBody,
  R2PutOptions,
  VectorizeIndex,
  VectorizeMatches,
  VectorizeQueryOptions,
} from "@cloudflare/workers-types";
import { Context, Effect, Layer, Schema } from "effect";

export class StorageError extends Schema.TaggedError<
  StorageError,
  { readonly brand: unique symbol }
>()("StorageError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface VectorizeInterface {
  readonly index: VectorizeIndex | null;
  readonly query: (
    vector: number[],
    options?: VectorizeQueryOptions
  ) => Effect.Effect<VectorizeMatches, StorageError>;
}

/**
 * Read-only Vectorize query service. Vectorize writes and retry queues remain
 * exclusively owned by `#shared/lib/db/vector-sync.ts`.
 */
export class Vectorize extends Context.Service<Vectorize, VectorizeInterface>()(
  "@baeventos/Vectorize"
) {
  static layer = (index: VectorizeIndex | null): Layer.Layer<Vectorize> =>
    Layer.succeed(
      Vectorize,
      Vectorize.of({
        index,
        query: Effect.fn("Vectorize.query")(function* (vector, options) {
          if (!index) {
            return { count: 0, matches: [] };
          }
          return yield* Effect.tryPromise({
            try: () => index.query(vector, options),
            catch: (cause) =>
              new StorageError({
                operation: "Vectorize.query",
                message: cause instanceof Error ? cause.message : String(cause),
                cause,
              }),
          });
        }),
      })
    );

  static testLayer = (
    initial: VectorizeMatches = { count: 0, matches: [] }
  ): Layer.Layer<Vectorize> =>
    Layer.succeed(
      Vectorize,
      Vectorize.of({
        index: null,
        query: Effect.fn("Vectorize.query")(() => Effect.succeed(initial)),
      })
    );
}

export interface R2BucketServiceInterface {
  readonly bucket: R2Bucket | null;
  readonly get: (
    key: string
  ) => Effect.Effect<R2ObjectBody | null, StorageError>;
  readonly put: (
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: R2PutOptions
  ) => Effect.Effect<R2Object | null, StorageError>;
  readonly delete: (
    keys: string | string[]
  ) => Effect.Effect<void, StorageError>;
}

function makeR2Impl(
  name: string,
  bucket: R2Bucket | null
): R2BucketServiceInterface {
  return {
    bucket,
    get: Effect.fn(`${name}.get`)(function* (key) {
      if (!bucket) return null;
      return yield* Effect.tryPromise({
        try: () => bucket.get(key),
        catch: (cause) =>
          new StorageError({
            operation: `${name}.get`,
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      });
    }),
    put: Effect.fn(`${name}.put`)(function* (key, value, options) {
      if (!bucket) return null;
      return yield* Effect.tryPromise({
        try: () => bucket.put(key, value as never, options),
        catch: (cause) =>
          new StorageError({
            operation: `${name}.put`,
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      });
    }),
    delete: Effect.fn(`${name}.delete`)(function* (keys) {
      if (!bucket) return;
      yield* Effect.tryPromise({
        try: () => bucket.delete(keys),
        catch: (cause) =>
          new StorageError({
            operation: `${name}.delete`,
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      });
    }),
  };
}

function makeMemoryR2Impl(): R2BucketServiceInterface {
  const store = new Map<string, Uint8Array>();
  return {
    bucket: null,
    get: (key) =>
      Effect.sync(() => {
        const bytes = store.get(key);
        if (!bytes) return null;
        return {
          key,
          size: bytes.byteLength,
          arrayBuffer: async () => bytes.slice().buffer,
          text: async () => new TextDecoder().decode(bytes),
          json: async <T = unknown>() =>
            JSON.parse(new TextDecoder().decode(bytes)) as T,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
        } as unknown as R2ObjectBody;
      }),
    put: (key, value) =>
      Effect.tryPromise({
        try: async () => {
          let bytes: Uint8Array;
          if (typeof value === "string") {
            bytes = new TextEncoder().encode(value);
          } else if (value instanceof ArrayBuffer) {
            bytes = new Uint8Array(value);
          } else if (ArrayBuffer.isView(value)) {
            bytes = new Uint8Array(
              value.buffer,
              value.byteOffset,
              value.byteLength
            );
          } else if (value instanceof Blob) {
            bytes = new Uint8Array(await value.arrayBuffer());
          } else {
            bytes = new Uint8Array(await new Response(value).arrayBuffer());
          }
          store.set(key, bytes);
          return { key, size: bytes.byteLength } as unknown as R2Object;
        },
        catch: (cause) =>
          new StorageError({
            operation: "MemoryR2.put",
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
      }),
    delete: (keys) =>
      Effect.sync(() => {
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          store.delete(key);
        }
      }),
  };
}

export class ArtworkR2 extends Context.Service<
  ArtworkR2,
  R2BucketServiceInterface
>()("@baeventos/ArtworkR2") {
  static layer = (bucket: R2Bucket | null): Layer.Layer<ArtworkR2> =>
    Layer.succeed(ArtworkR2, ArtworkR2.of(makeR2Impl("ArtworkR2", bucket)));
  static testLayer = (): Layer.Layer<ArtworkR2> =>
    Layer.succeed(ArtworkR2, ArtworkR2.of(makeMemoryR2Impl()));
}

export class IntakeEvidenceR2 extends Context.Service<
  IntakeEvidenceR2,
  R2BucketServiceInterface
>()("@baeventos/IntakeEvidenceR2") {
  static layer = (bucket: R2Bucket | null): Layer.Layer<IntakeEvidenceR2> =>
    Layer.succeed(
      IntakeEvidenceR2,
      IntakeEvidenceR2.of(makeR2Impl("IntakeEvidenceR2", bucket))
    );
  static testLayer = (): Layer.Layer<IntakeEvidenceR2> =>
    Layer.succeed(IntakeEvidenceR2, IntakeEvidenceR2.of(makeMemoryR2Impl()));
}
