import { describe, expect, it } from "vitest";

import {
  buildCloudflareBeaconConfig,
  renderCloudflareBeaconTag,
} from "./cf-web-analytics.ts";

describe("cloudflare web analytics helper", () => {
  it("returns null config and empty markup when token is missing or blank", () => {
    expect(buildCloudflareBeaconConfig(undefined)).toBeNull();
    expect(buildCloudflareBeaconConfig("   ")).toBeNull();
    expect(renderCloudflareBeaconTag(undefined)).toBe("");
    expect(renderCloudflareBeaconTag("")).toBe("");
  });

  it("renders the manual cloudflareinsights beacon tag when token is provided", () => {
    expect(buildCloudflareBeaconConfig("  tok_abc123  ")).toBe(
      '{"token":"tok_abc123"}'
    );
    const tag = renderCloudflareBeaconTag("tok_abc123");
    expect(tag).toContain(
      'src="https://static.cloudflareinsights.com/beacon.min.js"'
    );
    expect(tag).toContain("data-cf-beacon=");
    expect(tag).toContain("tok_abc123");
  });
});
