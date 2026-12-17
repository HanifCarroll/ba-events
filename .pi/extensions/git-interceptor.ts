import { evaluateVcsCommand } from "../../scripts/vcs-command-policy.js";

interface PiToolEvent {
  readonly toolName?: string;
  readonly input?: { readonly command?: unknown };
}

interface PiExtensionApi {
  on(
    event: "tool_call",
    handler: (
      event: PiToolEvent
    ) => { readonly block: true; readonly reason: string } | undefined
  ): void;
}

export default function gitInterceptor(pi: PiExtensionApi) {
  pi.on("tool_call", (event) => {
    if (event.toolName !== "bash") return undefined;
    const command = event.input?.command;
    if (typeof command !== "string") return undefined;
    const verdict = evaluateVcsCommand(command);
    if (!verdict.allowed) {
      return { block: true, reason: verdict.reason };
    }
    return undefined;
  });
}
