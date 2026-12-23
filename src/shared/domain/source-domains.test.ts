import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { isUuid, isUuidV1To5, isUuidV4 } from "#shared/contracts/primitives.ts";
import {
  buildReadVisibleTextIife,
  buildVisibleTextHelperSource,
} from "#shared/lib/browser/visible-text-script.ts";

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

  it("generates and executes bounded visible-text scripts while restoring hidden styles", () => {
    expect(buildVisibleTextHelperSource(16_000)).toContain("16000");
    const script = buildReadVisibleTextIife(12);
    expect(script).toMatch(/^\(\(\) => \{[\s\S]+\}\)\(\)$/);

    type FakeEl = {
      hidden?: boolean;
      ariaHidden?: boolean;
      opacity?: string;
      display?: string;
      text: string;
      styleAttr: string | null;
      matches: (sel: string) => boolean;
      getAttribute: (name: string) => string | null;
      setAttribute: (name: string, val: string) => void;
      removeAttribute: (name: string) => void;
      style: { setProperty: (prop: string, val: string) => void };
    };
    const makeEl = (
      text: string,
      opts: { ariaHidden?: boolean; opacity?: string; styleAttr?: string } = {}
    ): FakeEl => {
      const el: FakeEl = {
        text,
        ariaHidden: opts.ariaHidden ?? false,
        opacity: opts.opacity ?? "1",
        display: "block",
        styleAttr: opts.styleAttr ?? null,
        matches: (sel) =>
          Boolean(opts.ariaHidden && sel.includes('aria-hidden="true"')),
        getAttribute: (name) => (name === "style" ? el.styleAttr : null),
        setAttribute: (name, val) => {
          if (name === "style") {
            el.styleAttr = val;
            el.display = "block";
          }
        },
        removeAttribute: (name) => {
          if (name === "style") {
            el.styleAttr = null;
            el.display = "block";
          }
        },
        style: {
          setProperty: (prop, val) => {
            if (prop === "display") el.display = val;
          },
        },
      };
      return el;
    };

    const visibleEl = makeEl("Show en Palermo esta noche");
    const hiddenSlide = makeEl("Slide oculto", {
      ariaHidden: true,
      styleAttr: "color:red",
    });
    const transparentEl = makeEl("Invisible", { opacity: "0" });
    const nodes = [visibleEl, hiddenSlide, transparentEl];

    const body = {
      checkVisibility: () => true,
      closest: () => null,
      get innerText() {
        return nodes
          .filter((n) => n.display !== "none")
          .map((n) => n.text)
          .join(" ");
      },
    };
    const NodeFilter = { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
    const doc = {
      body,
      createTreeWalker: (
        _root: unknown,
        _whatToShow: number,
        filter: (el: FakeEl) => number
      ) => {
        let index = 0;
        return {
          nextNode: () => {
            while (index < nodes.length) {
              const node = nodes[index++];
              if (filter(node) === NodeFilter.FILTER_ACCEPT) return node;
            }
            return null;
          },
        };
      },
    };
    const getComputedStyle = (el: FakeEl) => ({
      display: el.display,
      opacity: el.opacity,
    });

    const output = runInNewContext(script, {
      document: doc,
      NodeFilter,
      getComputedStyle,
    }) as string;

    expect(output).toBe("Show en Pale");
    expect(hiddenSlide.styleAttr).toBe("color:red");
    expect(hiddenSlide.display).toBe("block");
    expect(transparentEl.styleAttr).toBeNull();
    expect(transparentEl.display).toBe("block");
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
