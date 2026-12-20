import { writeFileSync } from "node:fs";

import { createOpenAI } from "@ai-sdk/openai";

import {
  judgeScopeBatch,
  requestScopeJudgments,
  SCOPE_MODEL,
} from "./judge.ts";

let body: unknown;
let calls = 0;
const fetch: typeof globalThis.fetch = async (_url, init) => {
  calls++;
  body = JSON.parse(String(init?.body));
  const content = JSON.stringify({
    judgments: [
      {
        index: 0,
        scope: "in",
        kind: "guided_visit",
        reason: "It is a scheduled guided tour of an exhibition.",
      },
    ],
  });
  return Response.json({
    id: "test",
    object: "chat.completion",
    created: 1,
    model: SCOPE_MODEL,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
  });
};
const model = createOpenAI({ apiKey: "synthetic", fetch }).chat(SCOPE_MODEL);
const judgments = await judgeScopeBatch(
  [{ name: "Recorrido guiado por la muestra de grabados" }],
  requestScopeJudgments(model)
);
writeFileSync(process.argv[2], JSON.stringify({ body, calls, judgments }));
