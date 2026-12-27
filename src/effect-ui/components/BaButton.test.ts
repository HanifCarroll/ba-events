// @vitest-environment happy-dom
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { BaButton } from "./BaButton.ts";

const TestMessage = UiSchema.TaggedEnum({
  Activated: { source: Schema.String },
});

describe("BaButton", () => {
  it.effect(
    "defers button and link onClick callbacks until activation and blocks disabled handlers",
    () =>
      Effect.gen(function* () {
        let buttonFactoryCalls = 0;
        let disabledFactoryCalls = 0;
        let linkFactoryCalls = 0;
        let disabledLinkFactoryCalls = 0;

        const Harness = Html.component({
          name: "BaButtonHarness",
          props: Schema.Struct({}),
          model: Schema.Struct({ activated: Schema.Array(Schema.String) }),
          message: TestMessage,
        }).make({
          init: () => ({ activated: [] }),
          update: {
            Activated: ($, { source }) =>
              $.evolve({ activated: [...$.model.activated, source] }),
          },
          view: (h, model) =>
            h.div.children(
              BaButton(h, {
                variant: "primary",
                onClick: () => {
                  buttonFactoryCalls++;
                  return TestMessage.Activated({ source: "button" });
                },
                children: "Enabled button",
              }),
              BaButton(h, {
                variant: "outline",
                disabled: true,
                onClick: () => {
                  disabledFactoryCalls++;
                  return TestMessage.Activated({ source: "disabled-button" });
                },
                children: "Disabled button",
              }),
              BaButton(h, {
                variant: "tint",
                href: "#details",
                onClick: () => {
                  linkFactoryCalls++;
                  return TestMessage.Activated({ source: "link" });
                },
                children: "Enabled link",
              }),
              BaButton(h, {
                variant: "tint",
                href: "#blocked",
                disabled: true,
                onClick: () => {
                  disabledLinkFactoryCalls++;
                  return TestMessage.Activated({ source: "disabled-link" });
                },
                children: "Disabled link",
              }),
              h.p.attr("data-testid", "log").children(model.activated.join(","))
            ),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // Neither button nor link onClick should run during render.
        expect(buttonFactoryCalls).toBe(0);
        expect(disabledFactoryCalls).toBe(0);
        expect(linkFactoryCalls).toBe(0);
        expect(disabledLinkFactoryCalls).toBe(0);

        yield* play.click(
          HtmlLocator.role("button", { name: "Enabled button" })
        );
        expect(buttonFactoryCalls).toBe(1);

        yield* play.click(HtmlLocator.role("link", { name: "Enabled link" }));
        expect(linkFactoryCalls).toBe(1);

        expect(disabledFactoryCalls).toBe(0);
        expect(disabledLinkFactoryCalls).toBe(0);
        yield* play.expect(Locator.text("button,link")).toExist();
      }).pipe(Effect.provide(TestHost.layer()))
  );
});
