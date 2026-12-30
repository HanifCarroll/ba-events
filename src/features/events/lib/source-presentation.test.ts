import { describe, expect, it } from "vitest";

import {
  getExternalActionKind,
  getExternalActionKindForEvent,
  getExternalDestinationLabel,
  getExternalEventUrl,
  getExternalLinkType,
  getSourceLabel,
  isInstagramUrl,
} from "./source-presentation.ts";

describe("getExternalActionKind", () => {
  it("classifies ticketed sources as tickets", () => {
    expect(getExternalActionKind("passline")).toBe("tickets");
    expect(getExternalActionKind("eventbrite")).toBe("tickets");
    expect(getExternalActionKind("venti")).toBe("tickets");
  });

  it("classifies meetup as rsvp", () => {
    expect(getExternalActionKind("meetup")).toBe("rsvp");
  });

  it("classifies luma as register", () => {
    expect(getExternalActionKind("luma")).toBe("register");
  });

  it("classifies ba-tourism as a plain source view", () => {
    expect(getExternalActionKind("ba-tourism")).toBe("source");
  });

  it("falls back to a plain source view for unknown or missing sources", () => {
    expect(getExternalActionKind("some-future-source")).toBe("source");
    expect(getExternalActionKind(null)).toBe("source");
    expect(getExternalActionKind(undefined)).toBe("source");
  });
});

describe("getExternalLinkType", () => {
  it("keeps the legacy singular ticket value", () => {
    expect(getExternalLinkType("tickets")).toBe("ticket");
  });

  it("uses the action kind name for other kinds", () => {
    expect(getExternalLinkType("rsvp")).toBe("rsvp");
    expect(getExternalLinkType("register")).toBe("register");
    expect(getExternalLinkType("source")).toBe("source");
  });
});

describe("getExternalEventUrl", () => {
  it("prefers ticket_url over link", () => {
    expect(
      getExternalEventUrl({
        ticket_url: "https://example.com/tickets",
        link: "https://example.com",
      })
    ).toBe("https://example.com/tickets");
  });

  it("falls back to link when ticket_url is missing", () => {
    expect(
      getExternalEventUrl({ ticket_url: null, link: "https://example.com" })
    ).toBe("https://example.com");
  });

  it("returns null when neither URL exists", () => {
    expect(getExternalEventUrl({ ticket_url: null, link: null })).toBeNull();
  });
});

describe("getSourceLabel", () => {
  it("maps known sources to display names", () => {
    expect(getSourceLabel("passline")).toBe("Passline");
    expect(getSourceLabel("ba-tourism")).toBe("BA Tourism");
    expect(getSourceLabel("meetup")).toBe("Meetup");
  });

  it("returns null for unknown or missing sources", () => {
    expect(getSourceLabel("unknown-source")).toBeNull();
    expect(getSourceLabel(null)).toBeNull();
  });
});

describe("destination-aware external CTA classification", () => {
  it("detects Instagram URLs by hostname rather than query substrings", () => {
    expect(isInstagramUrl("https://www.instagram.com/p/demo/")).toBe(true);
    expect(isInstagramUrl("https://instagram.com/venue/")).toBe(true);
    expect(isInstagramUrl("https://demo.test/?ref=instagram.com")).toBe(false);
    expect(isInstagramUrl("https://www.passline.com/eventos/demo")).toBe(false);
  });

  it("does not label a non-Instagram ticket_url as Instagram", () => {
    const passlineFromIg = {
      source: "instagram",
      ticket_url: "https://www.passline.com/eventos/demo",
      link: "https://www.instagram.com/p/demo/",
    };
    const waFromIg = {
      source: "instagram",
      ticket_url: "https://wa.me/5491112345678",
      link: "https://www.instagram.com/p/demo/",
    };
    const igOnly = {
      source: "instagram",
      ticket_url: null,
      link: "https://www.instagram.com/p/demo/",
    };

    expect(getExternalActionKindForEvent(passlineFromIg)).toBe("tickets");
    expect(
      getExternalDestinationLabel(
        passlineFromIg.source,
        getExternalEventUrl(passlineFromIg)
      )
    ).toBe("Passline");

    expect(getExternalActionKindForEvent(waFromIg)).toBe("tickets");
    expect(
      getExternalDestinationLabel(
        waFromIg.source,
        getExternalEventUrl(waFromIg)
      )
    ).toBeNull();

    expect(getExternalActionKindForEvent(igOnly)).toBe("source");
    expect(
      getExternalDestinationLabel(igOnly.source, getExternalEventUrl(igOnly))
    ).toBe("Instagram");
  });
});
