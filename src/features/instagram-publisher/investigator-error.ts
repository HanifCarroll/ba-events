import { Schema } from "effect";

/** Use only for messages safe to include in a model session. */
export class InvestigatorToolError extends Error {}

export function investigatorErrorMessage(error: unknown) {
  if (error instanceof InvestigatorToolError) return error.message;
  if (Schema.isSchemaError(error)) {
    const raw = error.message
      .replace(
        /Expected no excess property\s+at \[[^\]]+\]/g,
        "Remove unexpected fields."
      )
      .replace(
        /\r?\n\s*at \["([^"]+)"\]/g,
        (_m, field: string) => ` :: ${field}`
      );
    const parts = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const sep = line.lastIndexOf(" :: ");
        if (sep === -1) return line;
        const msg = line.slice(0, sep);
        const field = line.slice(sep + 4);
        return `${field}: ${msg}`;
      });
    return parts.join("; ") || "Invalid input.";
  }
  return "The operation could not complete.";
}
