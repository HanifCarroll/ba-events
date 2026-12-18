import { Option } from "effect";
import { expect, it } from "vitest";

import { AppRoute } from "./routes.ts";

const wrongDate = "/events/1f1b127f-30c9-4ab1-9ccb-3fda6fc640b3";
const confirmedDate = "/events/4f7056b9-0795-401c-b42e-f0338e9afc8c";

it.each([
  [wrongDate, ""],
  [`${wrongDate}?lang=es`, "?lang=es"],
  [`${wrongDate}/?lang=en&from=chat&c=example`, "?lang=en&from=chat&c=example"],
  [wrongDate.replace("1f1b", "%31f1b"), ""],
])("redirects the wrong-date listing at %s", (path, search) => {
  const resolved = Option.getOrThrow(AppRoute.resolve(path));
  expect(resolved.redirected).toBe(true);
  expect(AppRoute.print(resolved.route)).toBe(`${confirmedDate}${search}`);
});

it.each([confirmedDate, "/events/synthetic-unrelated?lang=en"])(
  "leaves the event detail at %s alone",
  (path) => {
    const resolved = Option.getOrThrow(AppRoute.resolve(path));
    expect(resolved.redirected).toBe(false);
    expect(AppRoute.print(resolved.route)).toBe(path);
  }
);
