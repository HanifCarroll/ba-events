import { describe, expect, it } from "vitest";

import {
  sqlAgendaEligible,
  sqlDisplayableStatus,
  sqlInScope,
  sqlPublicLocation,
  sqlScheduledInScope,
  sqlUnknownEndCutoff,
} from "#shared/lib/db/event-visibility.ts";

import {
  DISPLAYABLE_EVENT_STATUSES,
  UNKNOWN_END_DURATION_MS,
  isDisplayableStatus,
  isSchemaOrgSoldOut,
  normalizeSchemaOrgEventStatus,
  normalizeSchemaOrgToken,
} from "./event-status.ts";

describe("event-status & visibility predicates", () => {
  it("recognizes displayable statuses and rejects internal/canceled ones", () => {
    expect(DISPLAYABLE_EVENT_STATUSES).toEqual(["scheduled", "past"]);
    expect(isDisplayableStatus("scheduled")).toBe(true);
    expect(isDisplayableStatus("past")).toBe(true);
    expect(isDisplayableStatus("canceled")).toBe(false);
    expect(isDisplayableStatus("postponed")).toBe(false);
    expect(isDisplayableStatus("pending_review")).toBe(false);
    expect(isDisplayableStatus(null)).toBe(false);
  });

  it("normalizes Schema.org and short eventStatus tokens consistently", () => {
    expect(
      normalizeSchemaOrgEventStatus("https://schema.org/EventCancelled")
    ).toBe("canceled");
    expect(normalizeSchemaOrgEventStatus("EventCanceled")).toBe("canceled");
    expect(
      normalizeSchemaOrgEventStatus("https://schema.org/EventPostponed")
    ).toBe("postponed");
    expect(
      normalizeSchemaOrgEventStatus("https://schema.org/EventScheduled")
    ).toBe("scheduled");
    expect(normalizeSchemaOrgEventStatus("confirmed")).toBe("scheduled");
    expect(normalizeSchemaOrgEventStatus("past")).toBe("past");
    expect(normalizeSchemaOrgEventStatus("EventMovedOnline")).toBeNull();
    expect(normalizeSchemaOrgEventStatus(42)).toBeNull();
    expect(normalizeSchemaOrgToken("https://schema.org/#SoldOut")).toBe(
      "soldout"
    );
    expect(isSchemaOrgSoldOut("https://schema.org/SoldOut")).toBe(true);
    expect(isSchemaOrgSoldOut("https://schema.org#SoldOut")).toBe(true);
    expect(isSchemaOrgSoldOut("https://schema.org/#SoldOut")).toBe(true);
    expect(isSchemaOrgSoldOut("Sold Out")).toBe(true);
    expect(isSchemaOrgSoldOut("SOLD_OUT")).toBe(true);
    expect(isSchemaOrgSoldOut("https://schema.org/InStock")).toBe(false);
  });

  it("builds canonical SQL visibility fragments and unknown-end cutoffs", () => {
    expect(sqlDisplayableStatus()).toBe("e.status IN ('scheduled', 'past')");
    expect(sqlDisplayableStatus("")).toBe("status IN ('scheduled', 'past')");
    expect(sqlInScope()).toBe("e.scope = 'in'");
    expect(sqlScheduledInScope()).toBe(
      "e.status = 'scheduled' AND e.scope = 'in'"
    );
    expect(sqlPublicLocation()).toBe(
      "coalesce(e.location_hidden, 0) = 0 AND coalesce(e.location_tba, 0) = 0"
    );
    expect(sqlAgendaEligible()).toContain("e.image_url IS NOT NULL");
    expect(UNKNOWN_END_DURATION_MS).toBe(3 * 60 * 60 * 1000);
    expect(sqlUnknownEndCutoff("2026-12-18T22:00:00.000Z")).toBe(
      "2026-12-18T19:00:00.000Z"
    );
  });
});
