import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it, vi } from "vitest";

import registerTool from "../../../scripts/publisher-investigator/tools.mjs";
import { runJsonFixture } from "../../../tests/support/run-fixture.ts";
import { recordDelegatedVeto } from "./delegation.ts";
import { endTime, type InvestigationRequest } from "./investigation.ts";
import { startInvestigator } from "./investigator-run.ts";
import { publicResearchUrl } from "./investigator-web.ts";

async function invokeTool(
  action: string,
  data: string,
  env: Record<string, string> = {}
) {
  const prevEnv = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    prevEnv.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    let pending: Promise<{ content: unknown }> | undefined;
    registerTool({
      registerTool(tool: {
        execute: (
          id: string,
          input: { action: string; data: string }
        ) => Promise<{ content: unknown }>;
      }) {
        pending = tool.execute("test", { action, data });
      },
    });
    if (!pending) throw new Error("Tool was not registered");
    const { content } = await pending;
    return content;
  } finally {
    for (const [key, value] of prevEnv.entries()) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
  }
}

it("names the data field and its limit when the adapter rejects oversized input", async () => {
  expect(await invokeTool("finish", "a".repeat(12_001))).toEqual([
    { type: "text", text: "data must be at most 12,000 characters." },
  ]);
});

it("explains the catalog-fix JSON shape without echoing malformed input", async () => {
  for (const data of ['{"id":"/synthetic/private/file"', "[]", "null"]) {
    expect(await invokeTool("catalog-fix", data)).toEqual([
      {
        type: "text",
        text: "data must be a JSON object with id, field, from, to, and evidence (and optional allOccurrences).",
      },
    ]);
  }
});

it("launches a detached transient user service with the remaining budget and a hard memory cap", async () => {
  const startsAt = Date.now();
  const cutoff = new Date(startsAt + 25 * 60_000);
  const request: InvestigationRequest = {
    id: "hoy-2026-11-25",
    revision: 1,
    startsAt,
    endsAt: endTime(startsAt, cutoff),
    cutoff: cutoff.toISOString(),
    slot: cutoff.toISOString(),
    copyHash: "copy",
    framesHash: "frames",
    input: {
      format: "hoy",
      from: "2026-11-25",
      to: "2026-11-25",
      caption: null,
      threads: null,
      events: [],
      frames: [],
    },
    events: [],
  };
  expect(request.endsAt - startsAt).toBe(5 * 60_000);
  const run = vi.fn(async (_argv: string[], _timeout: number) => ({
    out: "",
    err: "",
    code: 0,
  }));
  await startInvestigator(request, "/private/synthetic-run", run);
  const [argv, timeout] = run.mock.calls[0]!;
  expect(argv).toEqual(
    expect.arrayContaining([
      "systemd-run",
      "--user",
      "--collect",
      "MemoryMax=1000M",
      "MemorySwapMax=0",
      "investigator-run",
      "/private/synthetic-run",
    ])
  );
  expect(argv).not.toContain("--wait");
  expect(argv.find((arg) => arg.startsWith("RuntimeMaxSec="))).toMatch(
    /^RuntimeMaxSec=(29\d|300)$/u
  );
  expect(timeout).toBeLessThan(10_000);
});

async function withInvestigationFixture(
  check: (fixture: {
    state: string;
    id: string;
    dir: string;
    draftFile: string;
    eventId: string;
    draft: object;
    receipt: Parameters<typeof recordDelegatedVeto>[2];
    invoke: (action: string, data: unknown) => Promise<unknown>;
  }) => Promise<void> | void
) {
  const state = mkdtempSync(join(tmpdir(), "publisher-investigation-"));
  try {
    const id = "hoy-2026-11-25";
    const eventId = "10000000-0000-4000-8000-000000000001";
    const dir = join(state, "drafts", id, "investigation-1");
    const startsAt = Date.now();
    const request = {
      id,
      revision: 1,
      startsAt,
      endsAt: startsAt + 60_000,
      framesHash: "frames",
      copyHash: "copy",
      events: [{ id: eventId }],
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "request.json"), JSON.stringify(request));
    const draftFile = join(state, "drafts", `${id}.json`);
    const draft = {
      revision: 1,
      state: "previewed",
      framesHash: "frames",
      review: { investigation: { request } },
    };
    writeFileSync(draftFile, JSON.stringify(draft));
    const invoke = (action: string, data: unknown) =>
      invokeTool(action, JSON.stringify(data), {
        BA_INSTAGRAM_STATE_DIR: state,
        BA_INVESTIGATION_DIR: dir,
        BA_INVESTIGATION_ENTRY: fileURLToPath(
          new URL("../../../scripts/instagram-publisher.ts", import.meta.url)
        ),
        BA_INVESTIGATION_NODE: process.execPath,
        BA_INSTAGRAM_CATALOG_FIX_TOKEN_FILE: join(state, "no-token"),
      });
    const receipt = {
      actor: "hermes" as const,
      at: new Date(startsAt).toISOString(),
      reason: "Synthetic instruction",
      preview: {
        revision: 1,
        channel: "C_TEST",
        ts: "1.0",
        instagram: false,
        threads: true,
      },
    };
    await check({ state, id, dir, draftFile, eventId, draft, receipt, invoke });
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

const excludedFinding = {
  verdict: "exclude",
  reason: "Synthetic event is out of scope.",
};

it("wires the investigator tool adapter end to end for a real finish call in a Node subprocess", async () => {
  await withInvestigationFixture(({ state, dir, eventId }) => {
    const resultFile = join(dir, `${eventId}.result.json`);
    const finding = {
      ...excludedFinding,
      hermes_field: "venue",
      hermes: "Check the venue listing.",
    };
    const content = runJsonFixture(
      new URL("./investigator-tool.fixture.mjs", import.meta.url),
      ["finish", JSON.stringify([eventId, finding])],
      {
        BA_INSTAGRAM_STATE_DIR: state,
        BA_INVESTIGATION_DIR: dir,
        BA_INVESTIGATION_ENTRY: fileURLToPath(
          new URL("../../../scripts/instagram-publisher.ts", import.meta.url)
        ),
        BA_INVESTIGATION_NODE: process.execPath,
        BA_INSTAGRAM_CATALOG_FIX_TOKEN_FILE: join(state, "no-token"),
      },
      10_000,
      "node"
    );
    expect(content).toEqual([{ type: "text", text: '"Finding saved."' }]);
    expect(existsSync(resultFile)).toBe(true);
  });
});

it("returns a safe finish validation message and accepts a corrected finding", async () => {
  await withInvestigationFixture(async ({ dir, eventId, invoke }) => {
    const result = join(dir, `${eventId}.result.json`);
    const finding = { ...excludedFinding, hermes_field: "venue" };
    expect(
      await invoke("finish", [eventId, { ...finding, hermes: "a".repeat(301) }])
    ).toEqual([
      {
        type: "text",
        text: "hermes: Expected a value with a length of at most 300",
      },
    ]);
    expect(existsSync(result)).toBe(false);
    expect(
      await invoke("finish", [
        eventId,
        { ...finding, hermes: "Check the venue listing." },
      ])
    ).toEqual([{ type: "text", text: '"Finding saved."' }]);
    expect(existsSync(result)).toBe(true);
  });
});

it.each([
  excludedFinding,
  {
    verdict: "ask",
    question: "When does it start?",
    field: "time",
    checked: "Sources disagree.",
  },
])("requires a correction field for a $verdict finding", async (finding) => {
  await withInvestigationFixture(async ({ dir, eventId, invoke }) => {
    expect(
      await invoke("finish", [
        eventId,
        { ...finding, hermes: "Check the venue listing." },
      ])
    ).toEqual([
      {
        type: "text",
        text: "hermes_field: Name the field Hermes needs to correct.",
      },
    ]);
    expect(existsSync(join(dir, `${eventId}.result.json`))).toBe(false);
  });
});

it("does not expose the path of a missing cover image", async () => {
  await withInvestigationFixture(async ({ dir, invoke }) => {
    writeFileSync(
      join(dir, "evidence.json"),
      JSON.stringify({ frames: [join(dir, "missing.jpg")] })
    );
    expect(await invoke("image", "cover")).toEqual([
      { type: "text", text: "The operation could not complete." },
    ]);
  });
});

const cancellation = (id: string) => ({
  id,
  field: "status",
  from: "scheduled",
  to: "canceled",
  evidence: "https://source.example/",
  allOccurrences: false,
});

it("keeps the guarded catalog lock closed before and after a Threads-only approval", async () => {
  await withInvestigationFixture(
    async ({ dir, draftFile, eventId, draft, receipt, invoke }) => {
      const fix = cancellation(eventId);
      mkdirSync(join(dir, "catalog-fix.lock"));
      expect(await invoke("catalog-fix", fix)).toEqual([
        { type: "text", text: "The operation could not complete." },
      ]);
      writeFileSync(
        draftFile,
        JSON.stringify({
          ...draft,
          approvedSeenAt: null,
          delegatedApprovals: [receipt],
        })
      );
      // A Threads-only approval reaches the (held) catalog lock rather than losing ownership of the preview.
      expect(await invoke("catalog-fix", fix)).toEqual([
        { type: "text", text: "The operation could not complete." },
      ]);
    }
  );
});

const clearEnd = (id: string) => ({
  ...cancellation(id),
  field: "ends_at",
  from: "2026-12-03T02:30:00.000Z",
  to: null,
});

it.each([cancellation, clearEnd])(
  "rejects catalog corrections after an Instagram approval or a veto (%o)",
  async (correction) => {
    await withInvestigationFixture(
      async ({
        state,
        id,
        dir,
        draftFile,
        eventId,
        draft,
        receipt,
        invoke,
      }) => {
        const fix = correction(eventId);
        mkdirSync(join(dir, "catalog-fix.lock"));
        writeFileSync(
          draftFile,
          JSON.stringify({
            ...draft,
            approvedSeenAt: receipt.at,
            delegatedApprovals: [
              { ...receipt, preview: { ...receipt.preview, instagram: true } },
            ],
          })
        );
        const inactive = [
          {
            type: "text",
            text: "The investigation no longer owns this preview.",
          },
        ];
        expect(await invoke("catalog-fix", fix)).toEqual(inactive);
        writeFileSync(draftFile, JSON.stringify(draft));
        recordDelegatedVeto(state, id, receipt);
        expect(await invoke("catalog-fix", fix)).toEqual(inactive);
      }
    );
  }
);

it("rejects moving an end time and refuses a clear for an unflagged event", async () => {
  await withInvestigationFixture(async ({ eventId, invoke }) => {
    expect(
      await invoke("catalog-fix", {
        ...clearEnd(eventId),
        to: "2026-12-03T02:00:00.000Z",
      })
    ).toEqual([
      { type: "text", text: "to: An end time can only be cleared to null." },
    ]);
    expect(
      await invoke(
        "catalog-fix",
        clearEnd("00000000-0000-4000-8000-000000000099")
      )
    ).toEqual([
      { type: "text", text: "Only flagged events can be corrected." },
    ]);
  });
});

it.each([
  "https://127.0.0.1/",
  "https://[::1]/",
  "https://0127.0.0.1/",
  "https://some.host.local/",
  "https://user:password@public.example/",
  "https://public.example:8080/",
  "http://public.example/",
])("refuses nonpublic research URL %s", (url) => {
  expect(() => publicResearchUrl(url)).toThrow("public HTTPS");
});
