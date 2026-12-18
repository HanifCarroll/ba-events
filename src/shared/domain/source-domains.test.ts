import { describe, expect, it } from "vitest";

import {
  buildReadVisibleTextIife,
  buildVisibleTextHelperSource,
} from "#shared/lib/browser/visible-text-script.ts";
import { isUuid, isUuidV1To5, isUuidV4 } from "#shared/lib/effect/schema.ts";

import {
  SOCIAL_AND_LINK_SHELL_DOMAINS,
  TICKET_EVENT_DOMAINS,
  matchesDomainOrSubdomain,
} from "./source-domains.ts";

describe("source-domains, visible-text script, and UUID helpers", () => {
  it("matches exact domains and subdomains cleanly", () => {
    expect(
      matchesDomainOrSubdomain("www.passline.com", TICKET_EVENT_DOMAINS)
    ).toBe(true);
    expect(
      matchesDomainOrSubdomain("entradas.passline.com.", TICKET_EVENT_DOMAINS)
    ).toBe(true);
    expect(
      matchesDomainOrSubdomain("evilpassline.com", TICKET_EVENT_DOMAINS)
    ).toBe(false);
    expect(
      matchesDomainOrSubdomain("instagram.com", SOCIAL_AND_LINK_SHELL_DOMAINS)
    ).toBe(true);
  });

  it("generates bounded visible-text scripts", () => {
    expect(buildVisibleTextHelperSource(16_000)).toContain("16000");
    expect(buildReadVisibleTextIife(16_000)).toMatch(
      /^\(\(\) => \{[\s\S]+\}\)\(\)$/
    );
  });

  it("validates UUID variants consistently", () => {
    const v4 = "11111111-1111-4111-8111-111111111111";
    const generic = "11111111-1111-0111-0111-111111111111";
    expect(isUuid(v4)).toBe(true);
    expect(isUuidV4(v4)).toBe(true);
    expect(isUuidV1To5(v4)).toBe(true);
    expect(isUuid(generic)).toBe(true);
    expect(isUuidV4(generic)).toBe(false);
    expect(isUuidV1To5(generic)).toBe(false);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});
