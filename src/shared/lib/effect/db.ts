/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted @effect/sql-d1 service adapter */
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
} from "@cloudflare/workers-types";
import { D1Client } from "@effect/sql-d1";
import { Context, Effect, Layer, Schema } from "effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

export class DbError extends Schema.TaggedError<
  DbError,
  { readonly brand: unique symbol }
>()("DbError", {
  operation: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface DbInterface {
  readonly d1: D1Database;
  readonly client: D1Client.D1Client & SqlClient.SqlClient;
  readonly batch: <
    // oxlint-disable-next-line typescript/no-explicit-any -- Effect Statement<A> is invariant in A; generic tuple constraint requires any
    const Statements extends ReadonlyArray<Statement.Statement<any>>,
  >(
    statements: Statements
  ) => Effect.Effect<
    { readonly [K in keyof Statements]: Effect.Success<Statements[K]> },
    DbError
  >;
  readonly batchRaw: (
    statements: ReadonlyArray<D1PreparedStatement>
  ) => Effect.Effect<ReadonlyArray<D1Result<unknown>>, DbError>;
  readonly query: <A>(
    operation: string,
    run: (d1: D1Database) => Promise<A>
  ) => Effect.Effect<A, DbError>;
}

export class Db extends Context.Service<Db, DbInterface>()("@baeventos/Db") {
  static layer = (d1: D1Database): Layer.Layer<Db> =>
    Layer.effect(
      Db,
      Effect.gen(function* () {
        const client = yield* D1Client.D1Client;
        return Db.of({
          d1,
          client,
          batch: Effect.fn("Db.batch")(function* (statements) {
            return yield* client.batch(statements).pipe(
              Effect.mapError(
                (cause) =>
                  new DbError({
                    operation: "Db.batch",
                    message:
                      cause instanceof Error ? cause.message : String(cause),
                    cause,
                  })
              )
            );
          }),
          batchRaw: Effect.fn("Db.batchRaw")(function* (statements) {
            if (statements.length === 0) return [];
            return yield* Effect.tryPromise({
              try: () => d1.batch([...statements]),
              catch: (cause) =>
                new DbError({
                  operation: "Db.batchRaw",
                  message:
                    cause instanceof Error ? cause.message : String(cause),
                  cause,
                }),
            });
          }),
          query: Effect.fn("Db.query")(
            <A>(operation: string, run: (database: D1Database) => Promise<A>) =>
              Effect.tryPromise({
                try: () => run(d1),
                catch: (cause) =>
                  new DbError({
                    operation,
                    message:
                      cause instanceof Error ? cause.message : String(cause),
                    cause,
                  }),
              })
          ),
        });
      })
    ).pipe(
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- @cloudflare/workers-types declares D1Database as an abstract class
      Layer.provide(D1Client.layer({ db: d1 }).pipe(Layer.orDie))
    );

  static testLayer = (d1: D1Database): Layer.Layer<Db> => Db.layer(d1);
}
