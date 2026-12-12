/* oxlint-disable no-redeclare */
/* oxlint-disable effecttsgo/unstable-api-usage -- allowlisted effect/rpc contract (see docs/effect-4.md) */
import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

export const RpcAuthError = Schema.TaggedStruct("RpcAuthError", {
  message: Schema.String,
});

export const RpcValidationError = Schema.TaggedStruct("RpcValidationError", {
  message: Schema.String,
});

export const RpcInternalError = Schema.TaggedStruct("RpcInternalError", {
  message: Schema.String,
});

export const RpcDomainError = Schema.Union([
  RpcAuthError,
  RpcValidationError,
  RpcInternalError,
]);
export type RpcDomainError = typeof RpcDomainError.Type;

export const UserProfileSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  image: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["en", "es"]),
  isAdmin: Schema.Boolean,
});
export type UserProfile = typeof UserProfileSchema.Type;

export const ConversationSummarySchema = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  updated_at: Schema.String,
  preview: Schema.optional(Schema.String),
  pinned: Schema.optional(Schema.Boolean),
});
export type ConversationSummary = typeof ConversationSummarySchema.Type;

export const ConversationRecordSchema = Schema.Struct({
  id: Schema.String,
  user_id: Schema.String,
  title: Schema.NullOr(Schema.String),
  pinned: Schema.optional(Schema.Boolean),
  created_at: Schema.String,
  updated_at: Schema.String,
});

export const ConversationTurnSummarySchema = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  content: Schema.String,
  user_client_message_id: Schema.String,
  assistant_client_message_id: Schema.String,
});

export const ConversationMessageSchema = Schema.Struct({
  id: Schema.String,
  conversation_id: Schema.String,
  role: Schema.Literals(["user", "assistant", "system"]),
  content: Schema.String,
  created_at: Schema.String,
  client_message_id: Schema.optional(Schema.NullOr(Schema.String)),
  visible_content: Schema.optional(Schema.NullOr(Schema.String)),
  execution_trace: Schema.optional(Schema.Array(Schema.Unknown)),
  attached_data: Schema.optional(
    Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))
  ),
  response_contract_version: Schema.optional(Schema.NullOr(Schema.Finite)),
});

export const ConversationDetailSchema = Schema.Struct({
  conversation: ConversationRecordSchema,
  messages: Schema.Array(ConversationMessageSchema),
  turns: Schema.optional(Schema.Array(ConversationTurnSummarySchema)),
});

export const GetProfile = Rpc.make("getProfile", {
  payload: Schema.Struct({}),
  success: Schema.NullOr(UserProfileSchema),
  error: RpcDomainError,
});

export const UpdateDisplayName = Rpc.make("updateDisplayName", {
  payload: Schema.Struct({
    displayName: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(80)
    ),
  }),
  success: Schema.Struct({ ok: Schema.Boolean }),
  error: RpcDomainError,
});

export const UpdateLocalePreference = Rpc.make("updateLocalePreference", {
  payload: Schema.Struct({
    locale: Schema.Literals(["en", "es"]),
  }),
  success: Schema.Struct({ ok: Schema.Boolean }),
  error: RpcDomainError,
});

export const SignOut = Rpc.make("signOut", {
  payload: Schema.Struct({}),
  success: Schema.Struct({ ok: Schema.Boolean }),
  error: RpcDomainError,
});

export const DeleteAccount = Rpc.make("deleteAccount", {
  payload: Schema.Struct({}),
  success: Schema.Struct({ ok: Schema.Boolean }),
  error: RpcDomainError,
});

export const ListConversations = Rpc.make("listConversations", {
  payload: Schema.Struct({
    limit: Schema.optional(Schema.Finite),
  }),
  success: Schema.Array(ConversationSummarySchema),
  error: RpcDomainError,
});

export const SearchConversations = Rpc.make("searchConversations", {
  payload: Schema.Struct({
    query: Schema.String,
    limit: Schema.optional(Schema.Finite),
  }),
  success: Schema.Array(ConversationSummarySchema),
  error: RpcDomainError,
});

export const GetConversation = Rpc.make("getConversation", {
  payload: Schema.Struct({
    id: Schema.String,
  }),
  success: Schema.NullOr(ConversationDetailSchema),
  error: RpcDomainError,
});

export const CreateConversation = Rpc.make("createConversation", {
  payload: Schema.Struct({
    id: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
  }),
  success: ConversationRecordSchema,
  error: RpcDomainError,
});

export const UpdateConversation = Rpc.make("updateConversation", {
  payload: Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    pinned: Schema.optional(Schema.Boolean),
  }),
  success: ConversationRecordSchema,
  error: RpcDomainError,
});

export const DeleteConversation = Rpc.make("deleteConversation", {
  payload: Schema.Struct({
    id: Schema.String,
  }),
  success: Schema.Struct({ deleted: Schema.Boolean }),
  error: RpcDomainError,
});

export const AddMessage = Rpc.make("addMessage", {
  payload: Schema.Struct({
    conversationId: Schema.String,
    role: Schema.Literals(["user", "assistant", "system"]),
    content: Schema.String,
    visibleContent: Schema.optional(Schema.String),
    clientMessageId: Schema.optional(Schema.String),
    parentMessageId: Schema.optional(Schema.String),
    executionTrace: Schema.optional(Schema.Array(Schema.Unknown)),
    responseContractVersion: Schema.optional(Schema.Finite),
    attachedData: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  success: ConversationMessageSchema,
  error: RpcDomainError,
});

export const GenerateAndSaveTitle = Rpc.make("generateAndSaveTitle", {
  payload: Schema.Struct({
    conversationId: Schema.String,
    firstMessage: Schema.String,
  }),
  success: Schema.Struct({ title: Schema.String }),
  error: RpcDomainError,
});

export const BaEventosRpc = RpcGroup.make(
  GetProfile,
  UpdateDisplayName,
  UpdateLocalePreference,
  SignOut,
  DeleteAccount,
  ListConversations,
  SearchConversations,
  GetConversation,
  CreateConversation,
  UpdateConversation,
  DeleteConversation,
  AddMessage,
  GenerateAndSaveTitle
);
