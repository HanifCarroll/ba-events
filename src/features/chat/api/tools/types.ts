/**
 * Tool Registry Types
 *
 * Defines the shared types and helpers for the modular tool system.
 * Each tool uses the `defineTool` helper to ensure type safety.
 */

import type { Schema } from "effect";

import type { ChatEventPayload } from "#shared/lib/types.ts";

import type { UserToolContext } from "../user-tools.server.ts";
import type { BackgroundLookupData } from "./lookup-background.ts";
import type { SearchRetryBoundary } from "./search-retry.ts";

// ============================================================================
// CONTEXT TYPES
// ============================================================================

/**
 * Context passed to every tool execution.
 * Contains user auth context and locale information.
 */
export interface ToolExecutionContext {
  /** User authentication context from session */
  userContext: UserToolContext;
  /** Current locale for response formatting */
  locale: "en" | "es";
  /** Server-only constraint authority for a repeated search in the same turn. */
  searchRetryBoundary?: SearchRetryBoundary | undefined;
  /** UTC anchor of the previous search's relative date window. */
  searchAnchor?: string | undefined;
  /** Only used as retrieval exclusions when requesting new options. */
  shownEventIds?: ReadonlySet<string> | undefined;
  excludeShownEvents?: boolean | undefined;
  /** Explicit server-owned exclusions (e.g., pinned event on similar-events search). */
  excludeEventIds?: ReadonlySet<string> | undefined;
  /** Producer/SDK cancellation combined with this read's deadline. */
  abortSignal?: AbortSignal | undefined;
}

// ============================================================================
// RESULT TYPES
// ============================================================================

/**
 * Standard result shape returned by all tools.
 * The `formatted` field is what gets sent to Claude as tool_result content.
 */
export interface ToolResult {
  /** Whether the tool execution succeeded */
  success: boolean;
  /** Events to display in the UI (optional) */
  events?: ChatEventPayload[] | undefined;
  /** Untrusted public background snippets (optional, lookup_background only) */
  background?: BackgroundLookupData | null | undefined;
  /** JSON string sent to Claude as tool result */
  formatted: string;
  /** Error message if success is false */
  error?: string | undefined;
  /** Additional metadata for analytics */
  metadata?: Record<string, unknown> | undefined;
  /** Private planner bookkeeping; omitted from model-facing tool results. */
  searchRetryBoundary?: SearchRetryBoundary | undefined;
  /** UTC anchor actually used to resolve this search's dates. */
  searchAnchor?: string | undefined;
}

// ============================================================================
// TOOL DEFINITION
// ============================================================================

/**
 * JSON Schema type for Anthropic API.
 * This matches Anthropic's expected input_schema format.
 */
export interface AnthropicInputSchema {
  type: "object";
  properties: Record<
    string,
    {
      type: string;
      description?: string;
      enum?: string[];
      items?: { type: string };
    }
  >;
  required?: string[];
}

/**
 * Complete tool definition with schema, description, and execute function.
 *
 * @template TInput - Effect Schema type for input validation
 */
export interface ToolDefinition<
  TInput extends Schema.Top & Schema.Decoder<unknown> = Schema.Top &
    Schema.Decoder<unknown>,
> {
  /** Unique tool name (snake_case) */
  name: string;
  /** Description shown to Claude - should explain when/how to use the tool */
  description: string;
  /** Effect Schema for runtime input validation */
  inputSchema: TInput;
  /** JSON Schema for Anthropic API */
  anthropicSchema: AnthropicInputSchema;
  /** Whether this tool requires user authentication */
  requiresAuth: boolean;
  /** Execute the tool with validated input */
  execute: (
    input: TInput["Type"],
    context: ToolExecutionContext
  ) => Promise<ToolResult>;
}

/**
 * Helper function to define a tool with full type inference.
 * Ensures the tool definition matches the expected shape.
 *
 * @example
 * ```typescript
 * export const myTool = defineTool({
 *   name: 'my_tool',
 *   description: 'Does something useful',
 *   inputSchema: Schema.Struct({ query: Schema.String }),
 *   anthropicSchema: { type: 'object', properties: { query: { type: 'string' } } },
 *   requiresAuth: false,
 *   execute: async (input, context) => {
 *     return { success: true, formatted: JSON.stringify({ result: 'done' }) }
 *   }
 * })
 * ```
 */
export function defineTool<TInput extends Schema.Top & Schema.Decoder<unknown>>(
  definition: ToolDefinition<TInput>
): ToolDefinition<TInput> {
  return definition;
}
