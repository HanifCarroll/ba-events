import { describe, expect, it } from "vitest";

import {
  Admission,
  formatAdmissionForChatTool,
  formatAdmissionForPublisher,
  formatAdmissionForTelegram,
  hasKnownAdmission,
  isFreeAdmission,
  isPayWhatYouCan,
  resolveAdmission,
} from "./admission.ts";

describe("admission domain", () => {
  it("prioritizes pay-what-you-can over free and paid prices", () => {
    const pwyc = resolveAdmission({
      is_free: false,
      price: 5000,
      payWhatYouCan: true,
      priceAdvance: true,
    });
    expect(Admission.$is("PayWhatYouCan")(pwyc)).toBe(true);
    expect(isFreeAdmission({ is_free: true, payWhatYouCan: true })).toBe(false);
    expect(hasKnownAdmission({ is_free: false, payWhatYouCan: true })).toBe(
      true
    );
  });

  it("treats price === 0 as free even when is_free is false", () => {
    const free = resolveAdmission({ is_free: false, price: 0 });
    expect(Admission.$is("Free")(free)).toBe(true);
    expect(isFreeAdmission({ is_free: false, price: 0 })).toBe(true);
  });

  it("keeps unknown admission distinct from free", () => {
    const unknown = resolveAdmission({ is_free: false, price: null });
    expect(Admission.$is("Unknown")(unknown)).toBe(true);
    expect(hasKnownAdmission({ is_free: false, price: null })).toBe(false);
    expect(isFreeAdmission({ is_free: false, price: null })).toBe(false);
  });

  it("handles invalid prices, explicit payWhatYouCan: false, and paid fields", () => {
    for (const invalidPrice of [-100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        Admission.$is("Unknown")(
          resolveAdmission({ is_free: false, price: invalidPrice })
        )
      ).toBe(true);
    }
    expect(
      Admission.$is("Free")(
        resolveAdmission({
          payWhatYouCan: false,
          name: "Show a la gorra",
          is_free: true,
        })
      )
    ).toBe(true);
    const paid = resolveAdmission({
      is_free: false,
      price: 15000,
      priceAdvance: true,
    });
    expect(paid).toEqual(Admission.Paid({ amount: 15000, advance: true }));
  });

  it("detects pay-what-you-can phrases across title, Spanish description, and intake note", () => {
    expect(isPayWhatYouCan("Concierto a la gorra")).toBe(true);
    expect(isPayWhatYouCan("Concierto", "Entrada a la gorra en el patio")).toBe(
      true
    );
    expect(
      isPayWhatYouCan(
        "Concierto",
        null,
        "A contribución consciente, sugerido $8000."
      )
    ).toBe(true);
    expect(isPayWhatYouCan("Concierto", null, "Gratis con inscripción.")).toBe(
      false
    );
  });

  it("formats consistently across chat tool, Telegram, and publisher surfaces", () => {
    expect(formatAdmissionForChatTool({ is_free: false, price: 0 })).toBe(
      "Free"
    );
    expect(
      formatAdmissionForChatTool({
        is_free: false,
        price: null,
        payWhatYouCan: true,
      })
    ).toBe("Pay what you can");
    expect(formatAdmissionForChatTool({ is_free: false, price: 12000 })).toBe(
      "$12000 ARS"
    );
    expect(formatAdmissionForChatTool({ is_free: false, price: null })).toBe(
      "TBA"
    );

    expect(
      formatAdmissionForTelegram(
        { is_free: false, price: null, payWhatYouCan: true },
        "es"
      )
    ).toBe("A la gorra");
    expect(
      formatAdmissionForTelegram({ is_free: true, price: null }, "en")
    ).toBe("Free");
    expect(
      formatAdmissionForTelegram({ is_free: false, price: 10000 }, "es")
    ).toBe("ARS 10.000");
    expect(
      formatAdmissionForTelegram({ is_free: false, price: null }, "es")
    ).toBeNull();

    expect(
      formatAdmissionForPublisher({
        is_free: false,
        price: 10000,
        priceAdvance: true,
      })
    ).toBe("Anticipada $10.000");
    expect(
      formatAdmissionForPublisher({
        is_free: false,
        price: null,
        payWhatYouCan: true,
      })
    ).toBe("A la gorra");
    expect(
      formatAdmissionForPublisher({ is_free: false, price: null })
    ).toBeNull();
  });
});
