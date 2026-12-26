import { Data } from "effect";

import { t } from "#shared/copy/index.ts";

import { normalizeText } from "./text.ts";

/**
 * Canonical admission domain model (GLOSSARY.md: Admission, Free Admission, Pay What You Can).
 *
 * Precedence:
 * 1. Pay What You Can ("A la gorra") is distinct from Free Admission.
 * 2. Free Admission (`is_free === true` or `price === 0`).
 * 3. Fixed paid admission (`price > 0`, optional advance flag).
 * 4. Unknown admission (unstated price is unknown, never free).
 */
export type EventAdmission = Data.TaggedEnum<{
  readonly Free: {};
  readonly PayWhatYouCan: {};
  readonly Paid: {
    readonly amount: number;
    readonly advance: boolean;
  };
  readonly Unknown: {};
}>;

export const Admission = Data.taggedEnum<EventAdmission>();

const A_LA_GORRA = /\ba la gorra\b/;
const PAY_WHAT_YOU_CAN =
  /\b(?:a la gorra|contribucion consciente|a voluntad|paga lo que (?:quieras|puedas))\b/;

export function isPayWhatYouCanNote(priceNote?: string | null): boolean {
  return (
    typeof priceNote === "string" &&
    PAY_WHAT_YOU_CAN.test(normalizeText(priceNote))
  );
}

export function isPayWhatYouCan(
  name: string,
  descriptionEs?: string | null,
  priceNote?: string | null
): boolean {
  return (
    A_LA_GORRA.test(normalizeText(name)) ||
    A_LA_GORRA.test(normalizeText(descriptionEs ?? "")) ||
    isPayWhatYouCanNote(priceNote)
  );
}

export interface AdmissionInput {
  readonly is_free?: boolean | null | undefined;
  readonly price?: number | null | undefined;
  readonly payWhatYouCan?: boolean | null | undefined;
  readonly priceAdvance?: boolean | null | undefined;
  readonly name?: string | null | undefined;
  readonly description_es?: string | null | undefined;
  readonly priceNote?: string | null | undefined;
}

export function resolveAdmission(input: AdmissionInput): EventAdmission {
  const pwyc =
    typeof input.payWhatYouCan === "boolean"
      ? input.payWhatYouCan
      : input.name !== undefined ||
          input.description_es !== undefined ||
          input.priceNote !== undefined
        ? isPayWhatYouCan(
            input.name ?? "",
            input.description_es,
            input.priceNote
          )
        : false;
  if (pwyc) {
    return Admission.PayWhatYouCan();
  }
  if (input.is_free === true || input.price === 0) {
    return Admission.Free();
  }
  if (
    typeof input.price === "number" &&
    Number.isFinite(input.price) &&
    input.price > 0
  ) {
    return Admission.Paid({
      amount: input.price,
      advance: Boolean(input.priceAdvance),
    });
  }
  return Admission.Unknown();
}

export function isFreeAdmission(input: AdmissionInput): boolean {
  return Admission.$is("Free")(resolveAdmission(input));
}

export function hasKnownAdmission(input: AdmissionInput): boolean {
  return !Admission.$is("Unknown")(resolveAdmission(input));
}

export function formatAdmissionForChatTool(input: AdmissionInput): string {
  return Admission.$match(resolveAdmission(input), {
    Free: () => "Free",
    PayWhatYouCan: () => "Pay what you can",
    Paid: ({ amount }) => `$${amount} ARS`,
    Unknown: () => "TBA",
  });
}

export function formatAdmissionForTelegram(
  input: AdmissionInput,
  locale: "en" | "es"
): string | null {
  return Admission.$match(resolveAdmission(input), {
    Free: () => t(locale, "event_free"),
    PayWhatYouCan: () => t(locale, "home_price_pay_what_you_can"),
    Paid: ({ amount }) => {
      const formatted = new Intl.NumberFormat(
        locale === "es" ? "es-AR" : "en-US",
        { maximumFractionDigits: 0 }
      ).format(amount);
      return `ARS ${formatted}`;
    },
    Unknown: () => null,
  });
}

export function formatAdmissionForPublisher(
  input: AdmissionInput
): string | null {
  return Admission.$match(resolveAdmission(input), {
    Free: () => "Gratis",
    PayWhatYouCan: () => "A la gorra",
    Paid: ({ amount, advance }) => {
      const formatted = Math.round(amount)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
      return `${advance ? "Anticipada " : ""}$${formatted}`;
    },
    Unknown: () => null,
  });
}
