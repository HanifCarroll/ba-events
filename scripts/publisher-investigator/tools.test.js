import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";

import { beforeEach, expect, it, vi } from "vitest";

import register from "./tools.mjs";

const { exec } = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  return { execFile: Object.assign(() => {}, { [promisify.custom]: exec }) };
});

const children = [];

beforeEach(() => {
  children.length = 0;
  exec.mockReset().mockImplementation((_node, args, { signal }) => {
    const child = new EventEmitter();
    const { promise, resolve, reject } = Promise.withResolvers();
    const abort = () => reject(new Error("Synthetic child aborted."));
    signal?.addEventListener("abort", abort, { once: true });
    child.once("close", () => signal?.removeEventListener("abort", abort));
    children.push({
      data: args.at(-1),
      succeed() {
        resolve({ stdout: JSON.stringify(args.at(-1)) });
        child.emit("close", 0);
      },
      close() {
        child.emit("close", null, "SIGTERM");
      },
    });
    return Object.assign(promise, { child });
  });
});

function investigator() {
  let tool;
  register({ registerTool: (definition) => (tool = definition) });
  return (data, signal) =>
    tool.execute("test", { action: "image", data }, signal);
}

const started = () => children.map(({ data }) => data);
const incomplete = [
  { type: "text", text: "The operation could not complete." },
];

it("starts one child at a time in FIFO order without blocking another investigator", async () => {
  const invoke = investigator();
  const first = invoke("first");
  const second = invoke("second");
  const independent = investigator()("independent");
  await setImmediate();
  expect(started()).toEqual(["first", "independent"]);

  children[0].succeed();
  await setImmediate();
  expect(started()).toEqual(["first", "independent", "second"]);
  children[1].succeed();
  children[2].succeed();
  const results = await Promise.all([first, second, independent]);
  expect(results.map(({ content }) => content[0].text)).toEqual([
    '"first"',
    '"second"',
    '"independent"',
  ]);
});

it("settles an aborted queued call promptly without spawning it or blocking the next call", async () => {
  const invoke = investigator();
  const controller = new AbortController();
  const first = invoke("first");
  const queued = invoke("skip", controller.signal);
  const next = invoke("next");
  await setImmediate();
  controller.abort();
  await setImmediate();
  expect(started()).toEqual(["first"]);
  expect((await queued).content).toEqual(incomplete);

  children[0].succeed();
  await setImmediate();
  expect(started()).toEqual(["first", "next"]);
  children[1].succeed();
  await Promise.all([first, next]);
});

it("releases the queue after a child fails, but only after it closes", async () => {
  const invoke = investigator();
  const controller = new AbortController();
  const first = invoke("first", controller.signal);
  const next = invoke("next");
  await setImmediate();
  controller.abort();
  expect((await first).content).toEqual(incomplete);
  await setImmediate();
  expect(started()).toEqual(["first"]);

  children[0].close();
  await setImmediate();
  expect(started()).toEqual(["first", "next"]);
  children[1].succeed();
  expect((await next).content).toEqual([{ type: "text", text: '"next"' }]);
});
