import { describe, expect, it } from "vitest";

import {
  citesClock,
  citesDateAndClock,
  clockTokens,
} from "./clock-evidence.ts";
import { clockPairs } from "./clock-pairs.fixture.ts";

describe("paired Spanish clock citations", () => {
  it.each(clockPairs)("$name", ({ accepted, rejected }) => {
    expect(
      citesClock(accepted.quote, accepted.time, accepted.source),
      "complete claim"
    ).toBe(true);
    expect(
      citesClock(rejected.quote, rejected.time, rejected.source),
      "near miss"
    ).toBe(false);
  });
});

describe("intake clock tokens", () => {
  it.each([
    ["13pm", "13:00"],
    ["19pm", "19:00"],
    ["19 pm", "19:00"],
    ["19 p. m.", "19:00"],
    ["20:00 pm", "20:00"],
    ["23:00pm", "23:00"],
    ["23.45 pm", "23:45"],
    ["0 am", "00:00"],
    ["00:30 AM", "00:30"],
  ])("keeps the printed 24-hour time in %s", (source, time) => {
    expect([...clockTokens(source)].map((clock) => clock.time)).toEqual([time]);
    expect(citesClock(source.slice(0, -1), time, source)).toBe(false);
  });

  it.each(["23.45 am", "13 am", "0 pm", "00:30 pm", "24 am", "24:00 pm"])(
    "rejects a conflicting or out-of-range clock: %s",
    (source) => {
      expect([...clockTokens(source, true)]).toEqual([]);
    }
  );

  it.each([
    "Reservas 1100000000 de Lunes a Jueves de 12 a 19 pm por WhatsApp",
    "Duración: 19 pm",
    "19 pm de duración",
    "19 pm de anticipación",
    "$19 pm",
    "19 pm pesos",
    "+19 pm",
    "Mayores de 19 pm",
    "WhatsApp 1100000019 pm",
    "2026-11-19 pm",
  ])("does not take 19 pm out of context in %s", (source) => {
    expect(citesClock("19 pm", "19:00", source, 1, "caption")).toBe(false);
  });

  it.each(["17,30hs", "17,30 hs", "17,30h", "17,30 hrs"])(
    "reads a unit-marked comma clock: %s",
    (quote) => {
      expect(citesClock(quote, "17:30")).toBe(true);
      expect(citesClock(quote, "17:00")).toBe(false);
      expect(citesClock("17,30", "17:30", quote)).toBe(false);
    }
  );

  it.each([
    "$30,000",
    "1,5",
    "17,30",
    "$17,30 hs",
    "Precio: 17,30hs",
    "17,30 PM",
    "17,300 hs",
    "17,30 horas",
  ])("does not read %s as a comma clock", (quote) => {
    expect(citesClock(quote, "17:30")).toBe(false);
    expect(citesClock(quote, "01:05")).toBe(false);
    expect(citesClock(quote, "00:00")).toBe(false);
  });
  it.each([
    "del 20 al 24 de noviembre",
    "de 20 a 24 años",
    "entre 20 y 24 personas",
    "20 a 24 cuotas",
    "de 20 a 23 personas. Puertas 22 h",
    "20 en sala A - 24 h",
    "de 20 a 23, 22 hs",
    "20 a 23",
    "$20 a 24 h",
    "ARS 20 a 24 h",
    "USD 20:00 a 24 h",
    "20 a $23 h",
    "20 a 24:30 h",
    "viernes 20 a las 21 hs",
    "2026-11-20 - 21:00",
  ])("does not infer a start hour from %s", (excerpt) => {
    expect(citesClock(excerpt, "20:00")).toBe(false);
  });

  describe("dotted whole-hour units in retained posts", () => {
    it.each(["23.HS", "23.hs", "23.h", "23.hrs"])(
      "requires the complete dotted clock %s",
      (quote) => {
        const source = `DIC.26 SABADO ${quote}`;
        expect(citesClock(source, "23:00", source, 1, "flyer")).toBe(true);
        expect(citesClock(quote, "23:00", source, 1, "caption")).toBe(true);
        expect(citesClock("23", "23:00", source, 1, "caption")).toBe(false);
        expect(
          citesClock(quote.slice(0, -1), "23:00", source, 1, "caption")
        ).toBe(false);
      }
    );

    it.each(["Sábado 23.hs $5000", "26 DIC. 23.HS"])(
      "keeps the stated clock alongside another fact in %s",
      (source) => {
        expect(citesClock(source, "23:00", source, 1, "caption")).toBe(true);
        expect(citesClock(source, "23:00", source, 1, "flyer")).toBe(true);
      }
    );

    it.each([
      ["2.hs antes", "2.hs", "02:00"],
      ["2.hs. antes de la función", "2.hs.", "02:00"],
      ["2.hs.\nantes de la función", "2.hs.", "02:00"],
      ["12.hs de anticipación", "12.hs", "12:00"],
      ["3.hs de duración", "3.hs", "03:00"],
      ["Taller de 3.hs", "3.hs", "03:00"],
      ["Empezamos en 2.hs", "2.hs", "02:00"],
      ["Hasta las 23.hs", "23.hs", "23:00"],
      ["Hasta las\n23.hs", "23.hs", "23:00"],
      ["Desde: 21.hs\nHasta: 23.hs", "23.hs", "23:00"],
      ["21 a 23.hs", "23.hs", "23:00"],
      ["Precio: $23.hs", "23.hs", "23:00"],
      ["23.hs pesos", "23.hs", "23:00"],
      ["DIC.26", "26", "26:00"],
      ["DIC.23.HS", "23.HS", "23:00"],
      ["26/12.hs", "12.hs", "12:00"],
      ["2026-12-23.hs", "23.hs", "23:00"],
      ["23.5", "23.5", "23:00"],
      ["1.23.hs", "23.hs", "23:00"],
      ["1,5.hs", "5.hs", "05:00"],
      ["Sábado 23 .hs", "23 .hs", "23:00"],
      ["Sábado 23.horas", "23.horas", "23:00"],
      ["Sábado 24.hs", "24.hs", "24:00"],
    ])(
      "rejects %s as %s even if the caption quote is cropped",
      (source, quote, time) => {
        expect(citesClock(source, time, source, 1, "flyer")).toBe(false);
        expect(citesClock(source, time, source, 1, "caption")).toBe(false);
        expect(citesClock(quote, time, source, 1, "caption")).toBe(false);
      }
    );

    it.each(["21 a 23.hs", "de 21 hasta las 23.hs"])(
      "can use the opening hour of %s without citing its closing hour as a start",
      (source) => {
        expect(citesClock(source, "21:00", source, 1, "caption")).toBe(true);
        expect(citesClock(source, "23:00", source, 1, "caption")).toBe(false);
      }
    );

    it("does not add dotted clocks to official pages or ticket-sale dates", () => {
      expect([...clockTokens("SABADO 23.HS")]).toEqual([]);
      expect(citesDateAndClock("26/12 23.hs", "2026-12-26", "23:00")).toBe(
        false
      );
    });
  });

  it.each([
    ["2 hs. antes; sin excepción", "2 hs.", "02:00"],
    ["Retirá tu entrada 1 h. antes y presentala en puerta", "1 h.", "01:00"],
    ["2 hs antes", "2 hs", "02:00"],
    ["2 horas antes de la función", "2 horas", "02:00"],
    ["con 30 minutos de anticipación", "30 minutos", "00:30"],
    ["12 hs de anticipación", "12 hs", "12:00"],
  ])("does not read the lead time in %s as a clock", (source, quote, time) => {
    for (const kind of ["plain", "caption"] as const) {
      expect(citesClock(source, time, source, 1, kind)).toBe(false);
      expect(citesClock(quote, time, source, 1, kind)).toBe(false);
    }
  });

  it.each([
    ["de 9 a 13 horas", "09:00", "13:00", "13 horas"],
    ["20:00–23:30", "20:00", "23:30", "23:30"],
    ["de 8 pm a 11 pm", "20:00", "23:00", "11 pm"],
    ["23:00pm- 05:00am", "23:00", "05:00", "05:00am"],
    ["Iniciamos 00:30 AM a 5 AM", "00:30", "05:00", "5 AM"],
    ["20 a 00 h", "20:00", "00:00", "00 h"],
  ])("only uses the opening clock in %s", (range, start, end, endQuote) => {
    expect(citesClock(range, start)).toBe(true);
    expect(citesClock(range, end)).toBe(false);
    expect(citesClock(endQuote, end, range)).toBe(false);
    const independent = `${range}. Show: ${endQuote}`;
    expect(citesClock(independent, end)).toBe(true);
    expect(citesClock(endQuote, end, independent)).toBe(true);
    expect(citesClock(independent, end, independent, 2)).toBe(false);
  });

  it.each([
    ["día 21 - 18:00 hs", "21:00", "18:00"],
    ["Del 18 al 20 - 21 hs", "20:00", "21:00"],
    ["Viernes 20 - 23 hs", "20:00", "23:00"],
    ["vie 20 – 23 hs", "20:00", "23:00"],
    ["sábado 15 - 21 hs", "15:00", "21:00"],
    ["Miérc. el 15 - 21 hs", "15:00", "21:00"],
    ["noviembre 20 - 21 hs", "20:00", "21:00"],
    ["+18 - 23 hs", "18:00", "23:00"],
    ["+18pm - 23 hs", "18:00", "23:00"],
    ["2026-11-19 pm - 21:00", "19:00", "21:00"],
    ["20/11 - 21 hs", "11:00", "21:00"],
    ["20 / 11 - 21 hs", "11:00", "21:00"],
  ])(
    "does not turn the day or rating in %s into a clock",
    (excerpt, day, time) => {
      expect(citesClock(excerpt, day)).toBe(false);
      expect(citesClock(excerpt, time)).toBe(true);
    }
  );

  it.each([
    "Viernes de 20 - 23 hs",
    "Viernes desde 20 – 23 hs",
    "Viernes de las 20 a 23 hs",
    "Viernes. Horario: 20 - 23 hs",
    "Viernes\n20 - 23 hs",
    "Viernes 20 hs - 23 hs",
  ])("accepts a real range start in %s", (excerpt) => {
    expect(citesClock(excerpt, "20:00")).toBe(true);
    expect(citesClock(excerpt, "23:00")).toBe(false);
  });

  it.each([
    ["Sábado 14 a 18 hs", "14:00", "18:00"],
    ["Domingo 15 hasta 20 hs", "15:00", "20:00"],
    ["Viernes de las 20 a las 23 hs", "20:00", "23:00"],
    ["Viernes de las 20 a las 23", "20:00", "23:00"],
    ["desde las 21 hasta las 2", "21:00", "02:00"],
    ["de 21:00 a las 23:30 hs", "21:00", "23:30"],
    ["desde 20 hasta las 23 hs", "20:00", "23:00"],
    ["de la 1 a la 2 h", "01:00", "02:00"],
    ["desde la 1 hasta la 2 h", "01:00", "02:00"],
    ["DESDE LAS\n20 hasta\u00a0las 23 hs", "20:00", "23:00"],
    ["20 de noviembre: 18 a 21 hs", "18:00", "21:00"],
    ["20 de noviembre, 18–21 hs", "18:00", "21:00"],
    ["20 de setiembre: 18 - 21 hs", "18:00", "21:00"],
  ])(
    "uses the opening clock in %s rather than its closing hour",
    (excerpt, start, end) => {
      expect(citesClock(excerpt, start)).toBe(true);
      expect(citesClock(excerpt, end)).toBe(false);
    }
  );

  it("does not use either number from an opened span with only a marked closing clock", () => {
    const excerpt = "Mayores de 18 a las 21";
    expect(citesClock(excerpt, "18:00")).toBe(false);
    expect(citesClock(excerpt, "21:00")).toBe(false);
    expect(citesClock(`${excerpt}. Show: 21 hs`, "21:00")).toBe(true);
  });

  it("verifies the flyer’s stated start rather than an unstated hour", () => {
    const excerpt = "Todos los días de 20 a 24 h.";
    expect(citesClock(excerpt, "20:00")).toBe(true);
    expect(citesClock(excerpt, "21:00")).toBe(false);
  });

  it.each([
    ["Funciones: 20 y 21 a las 18:00 hs", "18:00", ["20:00", "21:00"]],
    ["Funciones: 12 y 13 a la 1:00", "01:00", ["12:00", "13:00"]],
    ["Viernes 20 a las 23 hs", "23:00", ["20:00"]],
    ["Sala Verde 20 hasta las 23 hs", "23:00", ["20:00"]],
    ["20—23 hs", "23:00", ["20:00"]],
  ] as const)(
    "does not use a clock introducer or unrelated punctuation as a range gap in %s",
    (excerpt, time, wrong) => {
      expect(citesClock(excerpt, time)).toBe(true);
      for (const value of wrong) expect(citesClock(excerpt, value)).toBe(false);
    }
  );

  it.each([
    ["10–15.50", "10:00"],
    ["Precios: 10–15.50 USD", "15:50"],
    ["10–15.50 USD", "10:00"],
    ["Precios: 10–15:50 ARS", "10:00"],
    ["10 a 15 pesos", "10:00"],
    ["10 a 15 $", "15:00"],
    ["10:00–15.50 (USD)", "10:00"],
    ["Precios: 10–15:50", "10:00"],
    ["10–15.50 $", "15:50"],
    ["$10–15 hs", "15:00"],
  ])("does not infer or cite a price as a clock in %s", (excerpt, time) => {
    expect(citesClock(excerpt, time)).toBe(false);
  });

  it.each([
    "Show 21 hs $8000 anticipada",
    "21 hs - $5000",
    "21:00 $8000",
    "21 hs - $20",
  ])("keeps the stated clock in %s next to a price", (excerpt) => {
    expect(citesClock(excerpt, "21:00")).toBe(true);
    expect(citesClock(excerpt, "20:00")).toBe(false);
  });

  it.each(["20 a 21 hs $8000", "20 a 21:00 ARS $8000"])(
    "keeps the range ending in an explicit clock before a price: %s",
    (excerpt) => {
      expect(citesClock(excerpt, "20:00")).toBe(true);
      expect(citesClock(excerpt, "21:00")).toBe(false);
    }
  );

  it("still reads a colon-ended clock range after a separate price", () => {
    expect(
      citesClock("Precios: 10–15.50 USD. Horario: 20–23:30", "20:00")
    ).toBe(true);
  });

  it("requires the hours unit in the quote when a dotted range end establishes the start", () => {
    const source = "Horario: 20–23.30 hs; precio $10";
    expect(citesClock(source, "20:00")).toBe(true);
    expect(citesClock("Horario: 20–23.30", "20:00", source)).toBe(false);
  });

  it.each([
    "Duración: de 2 a 3 horas",
    "dura 2 a 3 hs",
    "Duración estimada: 02:00 a 03:00",
    "de 2 a 3 horas de duración",
  ])("does not use either duration bound in %s", (duration) => {
    expect(citesClock(duration, "02:00")).toBe(false);
    expect(citesClock(duration, "03:00")).toBe(false);
    expect(citesClock(`${duration}. Show de 2 a 3 hs`, "02:00")).toBe(true);
  });

  it("does not join range endpoints across a separately cited sale date", () => {
    expect(citesDateAndClock("20 a 15/11 24 h", "2026-11-15", "20:00")).toBe(
      false
    );
    expect(citesDateAndClock("15/11 de 20 a 24 h", "2026-11-15", "20:00")).toBe(
      true
    );
  });

  it("does not match 24 as a start or turn it into 00:00", () => {
    for (const excerpt of ["24 h", "24:00", "de 20 a 24 h", "de 20 a 24:00"]) {
      expect(citesClock(excerpt, "24:00")).toBe(false);
      expect(citesClock(excerpt, "00:00")).toBe(false);
    }
  });

  it.each(["de 8 a 11 pm", "Música de las 8 a las 11 pm"])(
    "requires a separate citation for either hour in %s",
    (ambiguous) => {
      for (const time of ["08:00", "20:00", "23:00"])
        expect(citesClock(ambiguous, time)).toBe(false);
      expect(citesClock(`${ambiguous}. Show: 11 pm`, "23:00")).toBe(true);
      expect(citesClock("de 8 pm a 11 pm", "20:00")).toBe(true);
    }
  );

  it("requires the closing clock and its unit in the quote when they establish the start", () => {
    const source = "Show de 20 a 24 hs.";
    expect(citesClock("20", "20:00", source)).toBe(false);
    expect(citesClock("20 a 24", "20:00", source)).toBe(false);
    expect(citesClock("20 a 24 h", "20:00", source)).toBe(false);
    expect(citesClock("20 a 24 hs", "20:00", source)).toBe(true);
  });

  it("does not count range endpoints as separate same-time citations", () => {
    const range = "de 21 a 21 hs";
    expect(citesClock(range, "21:00", range, 2)).toBe(false);
    const both = `${range}. Show: 21 hs`;
    expect(citesClock(both, "21:00", both, 2)).toBe(true);
  });

  it("checks the source token before allowing a quote that ends partway through it", () => {
    expect(citesClock("a las 21", "21:00", "a las 21:30")).toBe(false);
    expect(citesClock("9:30", "09:30", "9:30 p. m.")).toBe(false);
    expect(citesClock("8:30 p. m.", "20:30", "9:30 p. m.")).toBe(false);
  });

  describe("legacy hrs clock citations", () => {
    it("does not require hrs in a standalone clock quote or use it to establish a clock", () => {
      const source = "Show 21:00 hrs";
      expect(
        [source, "21:00"].map((quote) => citesClock(quote, "21:00", source))
      ).toEqual([true, true]);
      expect(citesClock("Show 21 hrs", "21:00")).toBe(false);
      expect(citesClock("Show 21:00hrs", "21:00")).toBe(false);
    });

    it("reads compact hrs tokens inside Instagram captions while rejecting durations and partial quotes", () => {
      for (const [excerpt, expected] of [
        ["Sábado 21hrs en vivo", "21:00"],
        ["Apertura 14HRS", "14:00"],
        ["Puertas 18HRS en punto", "18:00"],
      ] as const) {
        expect(citesClock(excerpt, expected, excerpt, 1, "caption")).toBe(true);
      }
      expect(citesClock("21", "21:00", "Sábado 21hrs", 1, "caption")).toBe(
        false
      );
      expect(
        citesClock("2hrs de duracion", "02:00", undefined, 1, "caption")
      ).toBe(false);
      expect(citesClock("2hrs antes", "02:00", undefined, 1, "caption")).toBe(
        false
      );
    });

    it("does not use hrs to establish an ordinary range or extend its quote", () => {
      const bare = "de 20 a 23 hrs";
      expect(["20:00", "23:00"].map((time) => citesClock(bare, time))).toEqual([
        false,
        false,
      ]);
      const explicit = "de 20 a 23:30 hrs";
      expect(citesClock("de 20 a 23:30", "20:00", explicit)).toBe(true);
      expect(citesClock(explicit, "23:30")).toBe(false);
    });
  });

  it.each([
    ["19 y 21.30 hs Obra de prueba", "19:00", "21:30"],
    ["19 y 21 hs", "19:00", "21:00"],
    ["19, 21h", "19:00", "21:00"],
    ["19/21 hrs", "19:00", "21:00"],
    ["19/21hrs", "19:00", "21:00"],
    ["19 / 21 horas", "19:00", "21:00"],
    ["19 y 21.30", "19:00", "21:30"],
    ["19, 21:30", "19:00", "21:30"],
    ["19, 20 y 21 hs", "20:00", "21:00"],
    ["19, 20 y 21 hs", "19:00", "21:00"],
  ])("reads the listed clocks in %s (%s and %s)", (excerpt, first, last) => {
    expect([first, last].map((time) => citesClock(excerpt, time))).toEqual([
      true,
      true,
    ]);
  });

  it.each([
    ["Próxima edición 19/12, de 17 a 23, agenden!", "17:00", "23:00"],
    ["sábado 19 de 17 a 23", "17:00", "23:00"],
    ["19 de diciembre: de 0 a 24", "00:00", "24:00"],
  ])(
    "reads only the opening clock in the dated range %s",
    (excerpt, start, end) => {
      expect([start, end].map((time) => citesClock(excerpt, time))).toEqual([
        true,
        false,
      ]);
    }
  );

  it.each([
    ["de 17 a 23 años", "17:00"],
    ["para chicos de 6 a 12", "06:00"],
    ["entradas de 5 a 10 mil", "05:00"],
    ["de 17 a 23", "17:00"],
    ["19 y 21 butacas", "19:00"],
    ["19 y 21.30 hs", "20:00"],
    ["19/12, de 17 a 23 años", "17:00"],
    ["19/12. De 17 a 23", "17:00"],
    ["19/12, feria. De 17 a 23", "17:00"],
    ["19/12, feria de 17 a 23", "17:00"],
    ["99/99, de 17 a 23", "17:00"],
    ["19/12, de 17 a 25", "17:00"],
    ["19/12, 21 hs", "12:00"],
    ["sábado 19, 21 hs", "19:00"],
    ["de 19 a 21, 23 hs", "19:00"],
    ["de 19 a 21, 23 hs", "21:00"],
  ])("does not infer %s as evidence for %s", (excerpt, time) => {
    expect(citesClock(excerpt, time)).toBe(false);
  });

  it.each([
    ["19 y 21 hs", "19", "19:00"],
    ["19 y 21 hs", "19 y 21 h", "19:00"],
    ["19/21 hrs", "19/21 hr", "19:00"],
    ["19/21 hrs", "21 hr", "21:00"],
    ["19/12, de 17 a 23", "de 17 a 23", "17:00"],
    ["19/12, de 17 a 23", "19/12, de 17 a 2", "17:00"],
  ])(
    "requires the context of %s to be quoted in full",
    (source, excerpt, time) => {
      expect(citesClock(excerpt, time, source)).toBe(false);
    }
  );

  it("requires the entire compact slash range and never uses its end as a start", () => {
    const excerpt = "INAUGURACIÓN 10 DE DICIEMBRE 18/20 h";
    expect(citesClock(excerpt, "18:00", excerpt, 1, "caption")).toBe(true);
    expect(citesClock(excerpt, "20:00", excerpt, 1, "caption")).toBe(false);
    expect(citesClock("20 h", "20:00", excerpt, 1, "caption")).toBe(false);
    expect(citesClock("18/20", "18:00", excerpt, 1, "caption")).toBe(false);
    expect(
      citesClock("Inauguración 18/12", "18:00", undefined, 1, "caption")
    ).toBe(false);
    expect(citesClock("Funciones 16/18/20 hs", "20:00")).toBe(true);
    expect(citesClock("18/20 h, 21pm", "20:00")).toBe(false);
  });

  it("does not use dates as clocks", () => {
    for (const date of ["20.11", "20.11.2026", "20/11", "2026-11-20"])
      expect(citesClock(date, "20:11")).toBe(false);
  });
});
