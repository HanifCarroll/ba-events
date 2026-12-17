/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/rpc server layer (see docs/effect-4.md) */
import { Effect, Layer } from "effect";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { BaEventosRpc, type UserProfile } from "../api/BaEventosRpc.ts";
import {
  BaEventosBackend,
  rpcAuth,
  type SessionActor,
} from "./backend-types.ts";

const rpcSyntheticRequest = (
  headers: Readonly<Record<string, string | undefined>>
) => {
  const webHeaders = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) webHeaders.set(key, value);
  }
  const host = webHeaders.get("host") ?? "baeventos.com";
  return new Request(`https://${host}/api/rpc`, { headers: webHeaders });
};

const BaEventosRpcHandlers = BaEventosRpc.toLayer(
  Effect.gen(function* () {
    const backend = yield* BaEventosBackend;
    const currentUser = (
      headers: Readonly<Record<string, string | undefined>>
    ) => backend.currentSession(rpcSyntheticRequest(headers));
    const requireUser = (
      headers: Readonly<Record<string, string | undefined>>
    ) =>
      currentUser(headers).pipe(
        Effect.filterOrFail(
          (user): user is SessionActor => user !== null,
          () => rpcAuth()
        )
      );

    return {
      getProfile: (_payload, { headers }) =>
        currentUser(headers).pipe(
          Effect.map((user): UserProfile | null =>
            user
              ? {
                  id: user.id,
                  name: user.name,
                  email: user.email,
                  image: user.image,
                  locale: user.locale,
                  isAdmin: user.isAdmin,
                }
              : null
          )
        ),
      updateDisplayName: ({ displayName }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) =>
            backend.updateDisplayName(user.id, displayName.trim())
          ),
          Effect.map((ok) => ({ ok }))
        ),
      updateLocalePreference: ({ locale }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.updateLocale(user.id, locale)),
          Effect.map((ok) => ({ ok }))
        ),
      signOut: (_payload, { headers }) =>
        backend
          .signOut(rpcSyntheticRequest(headers))
          .pipe(Effect.map((ok) => ({ ok }))),
      deleteAccount: (_payload, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.deleteAccount(user.id)),
          Effect.map((ok) => ({ ok }))
        ),
      listConversations: ({ limit }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.listConversations(user, limit))
        ),
      searchConversations: ({ query, limit }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) =>
            backend.searchConversations(user, query, limit)
          )
        ),
      getConversation: ({ id }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.getConversation(user, id))
        ),
      createConversation: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.createConversation(user, input))
        ),
      updateConversation: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.updateConversation(user, input))
        ),
      deleteConversation: ({ id }, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.deleteConversation(user, id)),
          Effect.map((deleted) => ({ deleted }))
        ),
      addMessage: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.addMessage(user, input))
        ),
      generateAndSaveTitle: (input, { headers }) =>
        requireUser(headers).pipe(
          Effect.flatMap((user) => backend.generateAndSaveTitle(user, input)),
          Effect.map((title) => ({ title }))
        ),
    };
  })
);

export const BaEventosRpcLayer = RpcServer.layerHttp({
  group: BaEventosRpc,
  path: "/api/rpc",
  protocol: "http",
}).pipe(Layer.provide([BaEventosRpcHandlers, RpcSerialization.layerJson]));
