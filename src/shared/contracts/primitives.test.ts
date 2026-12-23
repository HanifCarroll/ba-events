import { asSchema, tool } from "ai";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { searchEventsInputSchema } from "#features/chat/api/tools/search-events.ts";
import { investigatorErrorMessage } from "#features/instagram-publisher/investigator-error.ts";
import { eventFacetsModelSchema } from "#shared/lib/ai/extract-facets.ts";

import { publicSearchInputSchema } from "../../mcp-worker/public.ts";
import { toStandardToolSchema, toStrictJsonSchema } from "./primitives.ts";

describe("Effect Schema Standard Schema & JSON Schema parity", () => {
  it("supports AI SDK v7 asSchema/tool validation and JSON Schema generation", async () => {
    const wrapped = toStandardToolSchema(searchEventsInputSchema);
    const sdkTool = tool({
      description: "search",
      inputSchema: wrapped,
      execute: async (input) => input,
    });
    const sdkSchema = asSchema(sdkTool.inputSchema);
    const jsonSchema = await sdkSchema.jsonSchema;
    expect(jsonSchema).toMatchObject({
      type: "object",
      properties: expect.objectContaining({
        query: expect.objectContaining({ type: "string" }),
        limit: expect.objectContaining({ type: "number" }),
      }),
    });
    const valid = await wrapped["~standard"].validate({
      query: "jazz",
      limit: 3,
    });
    expect("value" in valid && valid.value).toEqual({
      query: "jazz",
      limit: 3,
    });
    const invalid = await wrapped["~standard"].validate({ limit: "bad" });
    expect("issues" in invalid).toBe(true);
  });

  it("emits OpenAI strict JSON Schema without root $schema and enforces excess checks", () => {
    const sample = Schema.Struct({
      verdict: Schema.Literals(["ok", "wrong"]),
      nested: Schema.Struct({ count: Schema.Int }),
    });
    const strictSchema = toStrictJsonSchema(sample);
    expect(strictSchema).not.toHaveProperty("$schema");
    expect(strictSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        verdict: { type: "string", enum: ["ok", "wrong"] },
        nested: {
          type: "object",
          additionalProperties: false,
          properties: { count: { type: "integer" } },
        },
      },
    });

    try {
      Schema.decodeUnknownSync(sample)(
        { verdict: "ok", nested: { count: 1 }, leakedSecretField: true },
        { onExcessProperty: "error" }
      );
      expect.unreachable("Should fail on excess property");
    } catch (error) {
      const safeMessage = investigatorErrorMessage(error);
      expect(safeMessage).toContain("Remove unexpected fields.");
      expect(safeMessage).not.toContain("leakedSecretField");
    }
  });

  it("preserves clean JSON Schema shapes for facet extraction and public MCP", () => {
    const facetsStd = toStandardToolSchema(eventFacetsModelSchema);
    const facetsJson = facetsStd["~standard"].jsonSchema.input({
      target: "draft-07",
    }) as { properties: Record<string, unknown> };
    expect(facetsJson.properties.eventType).toMatchObject({ type: "array" });

    const mcpStd = toStandardToolSchema(publicSearchInputSchema);
    const mcpJson = mcpStd["~standard"].jsonSchema.input({
      target: "draft-07",
    }) as { properties: Record<string, unknown> };
    expect(mcpJson.properties.limit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 5,
    });
  });
});
