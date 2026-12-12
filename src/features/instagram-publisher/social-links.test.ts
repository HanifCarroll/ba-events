import { expect, it } from "vitest";

import { socialLink } from "./social-links.ts";

it("adds campaign tags without losing paging or the fragment, or duplicating a tag", () => {
  expect(
    socialLink("/?n=48&utm_source=old#agenda", "draft + 1", "threads")
  ).toBe(
    "https://baeventos.com/?n=48&utm_source=threads&utm_medium=social&utm_campaign=draft+%2B+1#agenda"
  );
});
