import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  allowedInstagramMedia,
  fetchInstagramImage,
  mediaUrls,
} from "./collection.ts";
import {
  candidateDoors,
  candidateStart,
  canonicalTicket,
  citesTicketDestination,
  decideMatch,
  hasOfficialTicketEvidence,
  ticketDestinationChanged,
  separatelyCitedDoors,
  validateEvidence,
  type Observation,
  type Media,
  type CatalogMatch,
} from "./planning.ts";
import { candidateError, decodeCandidate } from "./schema.ts";

const id = "10000000-0000-4000-8000-000000000001";
const eventId = "20000000-0000-4000-8000-000000000001";
const observationId = "30000000-0000-4000-8000-000000000001";
const candidate = () =>
  decodeCandidate({
    id,
    expected_revision: 0,
    intent: "create",
    target_event_id: null,
    name: "Synthetic Jazz",
    date: "2026-11-20",
    time: "21:00",
    venue_name: "Synthetic Venue",
    venue_id: id,
    description_es: null,
    description_en: null,
    categories: ["music"],
    status: "scheduled",
    price_kind: "unknown",
    price_ars: null,
    price_note: null,
    ticket_url: null,
    artwork_media_id: null,
    issues: [],
    notes: "",
    evidence: [
      {
        observation_id: observationId,
        fields: ["name", "date", "time", "venue"],
        excerpt: "Synthetic Jazz 20/11 21:00 Synthetic Venue",
        media_id: null,
      },
    ],
  });
const post: Observation = {
  id: observationId,
  post_id: "synthetic-post",
  source_username: "synthetic_venue",
  caption: "Synthetic Jazz 20/11 21:00 Synthetic Venue",
  observed_at: "2026-10-25T12:00:00Z",
  post_url: "https://www.instagram.com/p/synthetic/",
  authority: "venue",
};
const existing: CatalogMatch = {
  id: eventId,
  name: "Synthetic Jazz",
  starts_at: "2026-11-21T00:00:00Z",
  venue_id: id,
  ticket_url: null,
  link: null,
  updated_at: "2026-10-25T12:00:00Z",
  status: "scheduled",
};
const now = new Date("2026-10-25T12:00:00Z");

describe("Instagram candidate publication rules", () => {
  it("decodes optional boolean advance pricing and rejects it for non-fixed admission", () => {
    expect(candidate()).not.toHaveProperty("price_advance");
    expect(
      decodeCandidate({
        ...candidate(),
        price_kind: "fixed",
        price_ars: 10000,
        price_advance: true,
      }).price_advance
    ).toBe(true);
    expect(() =>
      decodeCandidate({ ...candidate(), price_advance: "true" })
    ).toThrow();
    expect(
      validateEvidence({ ...candidate(), price_advance: true }, [post], [], now)
    ).toContain("Only a fixed price may be an advance price");
  });

  it.each([
    ["expected_revision", 1.5, "Expected an integer"],
    ["price_ars", -1, "Expected a value greater than or equal to 0"],
  ])(
    "preserves the operator message for an invalid %s",
    (field, value, message) => {
      const input = { ...candidate(), [field]: value };
      expect.assertions(1);
      try {
        decodeCandidate(input);
      } catch (error) {
        expect(candidateError(error, input)).toBe(
          `Invalid candidate: ${field}: ${message}`
        );
      }
    }
  );
  it("rejects invalid calendar dates and retains the BA date when time is unknown", () => {
    expect(() =>
      candidateStart({ ...candidate(), date: "2026-11-31" })
    ).toThrow("Invalid calendar date");
    expect(candidateStart({ ...candidate(), time: null })).toBe(
      "2026-11-20T03:00:00.000Z"
    );
  });
  it("keeps an after-midnight door time distinct from an unknown start", () => {
    const input = {
      ...candidate(),
      time: null,
      doors_time: "00:30",
      doors_date: "2026-11-21",
    };
    expect(candidateStart(input)).toBe("2026-11-20T03:00:00.000Z");
    expect(candidateDoors(input)).toBe("2026-11-21T03:30:00.000Z");
    expect(validateEvidence(input, [post], [], now)).toContain(
      "Missing evidence for doors_time"
    );
    expect(
      validateEvidence({ ...input, doors_date: "2026-11-23" }, [post], [], now)
    ).toContain("Door time must be on the event date or an adjacent day");
    expect(
      candidateDoors({
        ...input,
        date: "2026-11-21",
        time: "01:00",
        doors_date: "2026-11-20",
        doors_time: "23:30",
      })
    ).toBe("2026-11-21T02:30:00.000Z");
  });
  it("rejects credits that are not present in their cited caption", () => {
    const input = {
      ...candidate(),
      performers: [{ name: "Uncredited Band" }],
      evidence: [
        {
          ...candidate().evidence[0],
          fields: [...candidate().evidence[0].fields, "performers" as const],
        },
      ],
    };
    expect(validateEvidence(input, [post], [], now)).toContain(
      "Instagram evidence must quote the name for performers: Uncredited Band"
    );
  });
  it("holds a performer quote cut short, but accepts a verbatim name and complete trimmed lines", () => {
    const caption = `${post.caption}\r\n  Nuestra función:  \r\n  Actúa: Luz y Sómbrá  `;
    const credit = {
      observation_id: observationId,
      fields: ["performers"] as const,
      excerpt: "Actúa: Luz",
      media_id: null,
    };
    const input = {
      ...candidate(),
      performers: [{ name: "Luz" }],
      evidence: [...candidate().evidence, credit],
    };
    expect(validateEvidence(input, [{ ...post, caption }], [], now)).toContain(
      "Credit and sale-opening caption evidence must quote complete lines"
    );
    expect(
      validateEvidence(
        {
          ...input,
          performers: [{ name: "LUZ Y SOMBRA" }],
          evidence: [
            ...candidate().evidence,
            { ...credit, excerpt: "Nuestra función:\nActúa: Luz y Sómbrá" },
          ],
        },
        [{ ...post, caption }],
        [],
        now
      )
    ).toEqual([]);
  });
  it("matches a performer in a complete caption line printed in mathematical bold", () => {
    const excerpt = "𝗘𝗦𝗖𝗥𝗜𝗧𝗢𝗥𝗔 𝗜𝗡𝗩𝗜𝗧𝗔𝗗𝗔: 𝗩𝗔𝗟𝗘𝗥𝗜𝗔 𝗝𝗔𝗕𝗘𝗞 ( @𝘃𝗮𝗹𝗲𝗿𝗶𝗮𝗷𝗮𝗯𝗲𝗸 )";
    const credit = {
      ...candidate().evidence[0],
      fields: ["performers"] as const,
      excerpt,
    };
    const posts = [{ ...post, caption: `${post.caption}\n${excerpt}` }];
    const verify = (name: string, quote = excerpt) =>
      validateEvidence(
        {
          ...candidate(),
          performers: [{ name }],
          evidence: [...candidate().evidence, { ...credit, excerpt: quote }],
        },
        posts,
        [],
        now
      );
    expect(verify("Valeria Jabek")).toEqual([]);
    expect(verify("𝗩𝗮𝗹𝗲𝗿𝗶𝗮 Jabek")).toEqual([]);
    expect(verify("Valeria Jabek", excerpt.normalize("NFKC"))).toContain(
      "Credit and sale-opening caption evidence must quote complete lines"
    );
  });
  it("lets the operator interpret an ordinary showtime and quotes a multiline doors label without interpreting it", () => {
    const excerpt = "Puertas:\n20 hs\nStand up show — sábado 21 hs";
    const posts = [{ ...post, caption: `${post.caption}\n${excerpt}` }];
    const evidence = [
      {
        ...candidate().evidence[0],
        fields: ["name", "venue", "date", "time", "doors_time"] as const,
        excerpt,
      },
    ];
    expect(
      validateEvidence(
        { ...candidate(), doors_time: "20:00", evidence },
        posts,
        [],
        now
      )
    ).toEqual([]);
  });
  it.each([
    ["21 hs", "21:00"],
    ["21:00", "21:00"],
    ["21.00 hs", "21:00"],
    ["20.30", "20:30"],
    ["9 PM", "21:00"],
    ["21 pm", "21:00"],
    ["9:30 p. m.", "21:30"],
    ["9:30 pm", "21:30"],
  ])(
    "finds door clock %s as %s without requiring a role label",
    (clock, time) => {
      const excerpt = `Apertura:\n${clock}`;
      const evidence = [
        ...candidate().evidence,
        {
          observation_id: observationId,
          fields: ["doors_time"] as const,
          excerpt,
          media_id: null,
        },
      ];
      const input = { ...candidate(), time: null, doors_time: time, evidence };
      const posts = [{ ...post, caption: `${post.caption}\n${excerpt}` }];
      expect(validateEvidence(input, posts, [], now)).toEqual([]);
      expect(
        validateEvidence({ ...input, doors_time: "09:30" }, posts, [], now)
      ).toContain("Door time must appear in the cited excerpt");
    }
  );
  it.each(["Puertas:21", "Apertura de sala: 21", "Horario:\n21"])(
    "matches a colon-delimited bare hour in %s",
    (excerpt) => {
      const quote = {
        ...candidate().evidence[0],
        fields: ["doors_time"] as const,
        excerpt,
      };
      const input = {
        ...candidate(),
        time: null,
        doors_time: "21:00",
        evidence: [...candidate().evidence, quote],
      };
      expect(
        validateEvidence(
          input,
          [{ ...post, caption: `${post.caption}\n${excerpt}` }],
          [],
          now
        )
      ).toEqual([]);
      expect(
        validateEvidence(
          input,
          [{ ...post, caption: `${post.caption}\n${excerpt}:30` }],
          [],
          now
        )
      ).toContain("Door time must appear in the cited excerpt");
    }
  );
  it("matches a caption clock at a bare hour without inspecting the entry line’s wording", () => {
    const caption =
      "Ingreso a las 21. A las 21:45 aproximadamente comienza el espectáculo.";
    const quote = {
      ...candidate().evidence[0],
      fields: ["doors_time"] as const,
      excerpt: "a las 21",
    };
    const input = {
      ...candidate(),
      time: null,
      doors_time: "21:00",
      evidence: [...candidate().evidence, quote],
    };
    const posts = [{ ...post, caption: `${post.caption}\n${caption}` }];
    expect(validateEvidence(input, posts, [], now)).toEqual([]);
    expect(
      validateEvidence({ ...input, doors_time: "18:00" }, posts, [], now)
    ).toContain("Door time must appear in the cited excerpt");
    expect(
      validateEvidence(
        {
          ...input,
          evidence: [
            ...candidate().evidence,
            { ...quote, excerpt: "Boletería a las 21" },
          ],
        },
        posts,
        [],
        now
      )
    ).toContain("Caption evidence must be an exact excerpt");
  });
  it("verifies a retained flyer clock for the field the agent cites", () => {
    const caption = `${post.caption}\nLos horarios de los flyers son de ingreso.`;
    const posts = [{ ...post, caption }];
    const flyer: Media = {
      id: eventId,
      observation_id: observationId,
      object_key: "synthetic.jpg",
      sha256: "a".repeat(64),
      content_type: "image/jpeg",
    };
    const flyerClock = {
      ...candidate().evidence[0],
      excerpt: "21:00",
      media_id: flyer.id,
    };
    const base = {
      ...candidate().evidence[0],
      fields: ["name", "date", "venue"] as const,
      excerpt: caption,
    };
    expect(
      validateEvidence(
        {
          ...candidate(),
          time: null,
          doors_time: "21:00",
          evidence: [base, { ...flyerClock, fields: ["doors_time"] }],
        },
        posts,
        [flyer],
        now
      )
    ).toEqual([]);
  });
  it("verifies the dotted Start Time on a retained flyer", () => {
    const flyer: Media = {
      id: eventId,
      observation_id: observationId,
      object_key: "synthetic.jpg",
      sha256: "a".repeat(64),
      content_type: "image/jpeg",
    };
    const quote = {
      observation_id: observationId,
      fields: ["name", "date", "time", "venue"] as const,
      excerpt: "DIC.26 SABADO 23.HS",
      media_id: flyer.id,
    };
    const input = {
      ...candidate(),
      date: "2026-12-26",
      time: "23:00",
      evidence: [quote],
    };
    expect(validateEvidence(input, [post], [flyer], now)).toEqual([]);
    expect(
      validateEvidence({ ...input, time: "26:00" }, [post], [flyer], now)
    ).toContain("Start time must appear in the cited excerpt");
    const equalDoors = (excerpt: string) =>
      validateEvidence(
        {
          ...input,
          doors_time: "23:00",
          evidence: [
            { ...quote, fields: [...quote.fields, "doors_time"], excerpt },
          ],
        },
        [post],
        [flyer],
        now
      );
    expect(equalDoors(quote.excerpt)).toEqual([
      "Equal doors and start times need two separate clocks in the doors excerpt",
    ]);
    expect(equalDoors(`Puertas 23.HS\n${quote.excerpt}`)).toEqual([]);
  });
  it("uses spaced hours and minutes only with a complete hour unit", () => {
    const flyer: Media = {
      id: eventId,
      observation_id: observationId,
      object_key: "synthetic.jpg",
      sha256: "a".repeat(64),
      content_type: "image/jpeg",
    };
    const verify = (
      caption: string,
      time: string,
      excerpt = caption,
      media_id: string | null = null
    ) =>
      validateEvidence(
        {
          ...candidate(),
          time,
          evidence: [{ ...candidate().evidence[0], excerpt, media_id }],
        },
        [{ ...post, caption }],
        [flyer],
        now
      );
    const missing = ["Start time must appear in the cited excerpt"];
    expect(verify("20 30 hs", "20:30")).toEqual([]);
    expect(verify(post.caption, "20:30", "20 30hs", flyer.id)).toEqual([]);
    expect(verify("20 30 h", "20:30")).toEqual([]);
    expect(verify("20 30hrs", "20:30")).toEqual([]);
    expect(verify("Sábado 12 20 30 hs", "20:30")).toEqual([]);
    for (const dated of [
      "Sábado 12 20 hs",
      "12/12 20 hs",
      "2026-12-12 20 hs",
    ]) {
      expect(verify(dated, "20:00")).toEqual([]);
      expect(verify(dated, "12:20")).toEqual(missing);
    }
    expect(verify("20 30 hs", "20:00")).toEqual(missing);
    expect(verify("20 30 hs", "20:30", "20 30")).toEqual(missing);
    expect(verify("20 30", "20:30")).toEqual(missing);
    expect(verify("$20 300", "20:30")).toEqual(missing);
    expect(verify("Precio: $20 30 hs", "20:30")).toEqual(missing);
  });
  it("uses a whole hour after desde las or a partir de las for either clock", () => {
    for (const [field, label] of [
      ["time", "Start"],
      ["doors_time", "Door"],
    ] as const) {
      const verify = (caption: string, time: string, excerpt = caption) =>
        validateEvidence(
          {
            ...candidate(),
            time: null,
            [field]: time,
            evidence: [
              {
                ...candidate().evidence[0],
                fields: ["name", "date", "venue", field],
                excerpt,
              },
            ],
          },
          [{ ...post, caption }],
          [],
          now
        );
      const missing = [`${label} time must appear in the cited excerpt`];
      for (const excerpt of [
        "desde las 16",
        "DESDE LAS 16",
        "a partir de las 16",
      ])
        expect(verify(excerpt, "16:00")).toEqual([]);
      expect(verify("desde las 16", "16:30")).toEqual(missing);
      expect(verify("desde 16", "16:00")).toEqual(missing);
      expect(verify("desde las 16 30", "16:00")).toEqual(missing);
      expect(verify("desde las 16 / 12", "16:00")).toEqual(missing);
      expect(verify("desde las 16", "16:00", "16")).toEqual(missing);
      expect(verify("desde las 16:30", "16:00", "desde las 16")).toEqual(
        missing
      );
      expect(verify("desde las 16 a las 21", "21:00")).toEqual(missing);
    }
  });
  it("accepts only the stated start from the flyer’s shared-unit range", () => {
    const flyer: Media = {
      id: eventId,
      observation_id: observationId,
      object_key: "synthetic.jpg",
      sha256: "a".repeat(64),
      content_type: "image/jpeg",
    };
    const evidence = [
      {
        ...candidate().evidence[0],
        fields: ["name", "date", "venue"] as const,
      },
      {
        observation_id: observationId,
        fields: ["time"] as const,
        excerpt: "Todos los días de 20 a 24 h. Ronda de cantantes.",
        media_id: flyer.id,
      },
    ];
    const input = { ...candidate(), time: "20:00", evidence };
    expect(validateEvidence(input, [post], [flyer], now)).toEqual([]);
    expect(
      validateEvidence({ ...input, time: "21:00" }, [post], [flyer], now)
    ).toEqual(["Start time must appear in the cited excerpt"]);
  });
  describe("schedule ranges as Start Time evidence", () => {
    const verify = (
      line: string,
      time: string,
      excerpt = line,
      onFlyer = false,
      date = "2027-01-05",
      dateEvidence: "separate" | "schedule" | "duplicate" = "separate",
      dateExcerpt = excerpt
    ) => {
      const flyer: Media = {
        id: eventId,
        observation_id: observationId,
        object_key: "synthetic.jpg",
        sha256: "a".repeat(64),
        content_type: "image/jpeg",
      };
      const dateLine =
        dateEvidence === "separate"
          ? `Taller Sintético — fecha ${date}`
          : "Taller Sintético";
      const quote = candidate().evidence[0];
      const schedule = {
        ...quote,
        excerpt,
        media_id: onFlyer ? flyer.id : null,
      };
      const nameFields =
        dateEvidence === "separate"
          ? (["name", "date", "venue"] as const)
          : (["name", "venue"] as const);
      return validateEvidence(
        {
          ...candidate(),
          date,
          time,
          evidence: [
            { ...quote, fields: nameFields, excerpt: dateLine },
            {
              ...schedule,
              fields: dateEvidence === "schedule" ? ["time", "date"] : ["time"],
            },
            ...(dateEvidence === "duplicate"
              ? [
                  {
                    ...schedule,
                    excerpt: dateExcerpt,
                    fields: ["date"] as const,
                  },
                ]
              : []),
          ],
        },
        [{ ...post, caption: onFlyer ? dateLine : `${dateLine}\n${line}` }],
        onFlyer ? [flyer] : [],
        now
      );
    };

    it.each([
      ["Martes SUPER JAM DE JAZZ 19pm", "19:00", "05"],
      ["📌 Martes 10 a 12", "10:00", "05"],
      ["MARTES 10 A 12", "10:00", "05"],
      ["• MIÉRCOLES: de 9-12", "09:00", "06"],
      ["! miercoles de 0 – 24", "00:00", "06"],
      ["SÁBADO:23–24", "23:00", "09"],
      ["sabado de 09 a 12.", "09:00", "09"],
      ["Show a las 21 hs. Después habrá una charla", "21:00", "05"],
      ["Show a las 21 hs. Después, habrá una charla", "21:00", "05"],
    ])("verifies %s in captions and on retained flyers", (line, time, day) => {
      expect(verify(line, time, line, false, `2027-01-${day}`)).toEqual([]);
      expect(verify(line, time, line, true, `2027-01-${day}`)).toEqual([]);
    });

    it.each([
      ["Lunes a miércoles de 14 a 18 (hora Arg.)", "2027-04-19"],
      ["Lunes a miércoles de 14 a 18 (hora Argentina)", "2027-04-20"],
      ["Lunes a miércoles de 14 a 18", "2027-04-21"],
      ["Lunes a domingo de 14 a 18", "2027-04-25"],
    ])("uses the opening hour in %s on %s", (line, date) => {
      const range = line.split(" (")[0];
      expect(verify(line, "14:00", line, false, date)).toEqual([]);
      expect(verify(line, "14:00", range, false, date)).toEqual([]);
      expect(verify(line, "14:00", line, true, date)).toEqual([]);
    });

    it.each([
      ["Sábado 23:00 a 05:00", "2027-01-09", "23:00"],
      ["Lunes a viernes 10:00 a 20:00", "2027-01-08", "10:00"],
      ["Viernes 8 de enero, 20:00 a 22:00 (hora Arg.)", "2027-01-08", "20:00"],
      ["20:00 a 22:00 (hora Arg.).", "2027-01-08", "20:00"],
      ["Función 20:00 a 22:00 hora Argentina", "2027-01-08", "20:00"],
      ["16 a 19:30 (hora Arg.) para inscribirse", "2027-01-08", "16:00"],
      ["Martes de 17:35 a 17:05", "2027-01-05", "17:35"],
    ])("preserves existing clock evidence for %s", (line, date, time) => {
      expect(verify(line, time, line, false, date)).toEqual([]);
      expect(verify(line, time, line, true, date)).toEqual([]);
    });

    it("still accepts a standalone clock quote within a schedule source line", () => {
      expect(verify("16:05 a 19 (hora Arg.)", "16:05", "16:05")).toEqual([]);
    });

    it.each(["Viernes 20 - 21:30", "Viernes 20 – 21.30"])(
      "keeps the calendar day distinct from the clock in %s",
      (line) => {
        for (const onFlyer of [false, true]) {
          expect(verify(line, "20:00", line, onFlyer, "2026-11-20")).toEqual([
            "Start time must appear in the cited excerpt",
          ]);
          expect(
            verify(line, "21:30", line, onFlyer, "2026-11-20", "schedule")
          ).toEqual([]);
        }
      }
    );

    it.each([
      ["16 - 19.30 (hora Arg.)", "19:30"],
      ["16–19:45 (hora Argentina)", "19:45"],
    ])(
      "uses %s as a Start Time range but not a calendar date",
      (line, closing) => {
        const date = "2027-01-08";
        for (const onFlyer of [false, true]) {
          expect(verify(line, "16:00", line, onFlyer, date)).toEqual([]);
          expect(verify(line, closing, line, onFlyer, date)).toEqual([
            "Start time must appear in the cited excerpt",
          ]);
          expect(
            verify(line, "16:00", line, onFlyer, date, "schedule")
          ).toEqual(["Missing evidence for date"]);
        }
        expect(
          verify(line, "16:00", line, false, date, "duplicate", "16")
        ).toEqual(["Missing evidence for date"]);
      }
    );

    it.each([" - ", "–"])(
      "keeps a dotted calendar date before %s distinct from the clock",
      (dash) => {
        const date = "2026-12-11";
        for (const note of ["", " (hora Arg.)"]) {
          const line = `Viernes 11.12${dash}21:00${note}`;
          for (const onFlyer of [false, true]) {
            expect(verify(line, "11:12", line, onFlyer, date)).toEqual([
              "Start time must appear in the cited excerpt",
            ]);
            expect(
              verify(line, "21:00", line, onFlyer, date, "schedule")
            ).toEqual([]);
          }
        }
      }
    );

    it.each([
      ["Lunes a viernes 10 a 19.30", "10:00", "19:30"],
      ["23 a 05.30 (hora Arg.)", "23:00", "05:30"],
    ])(
      "does not reuse the closing clock of %s when the opening does not qualify",
      (line, opening, closing) => {
        for (const onFlyer of [false, true])
          for (const time of [opening, closing])
            expect(verify(line, time, line, onFlyer)).toEqual([
              "Start time must appear in the cited excerpt",
            ]);
      }
    );

    it.each([" - ", "–"])(
      "does not read the %s clock range after a weekday span as a calendar date",
      (dash) => {
        for (const closing of ["19:30", "19.30"])
          for (const note of ["", " (hora Arg.)"])
            for (const onFlyer of [false, true]) {
              const line = `Lunes a viernes 10${dash}${closing}${note}`;
              expect(verify(line, "10:00", line, onFlyer)).toEqual([
                "Start time must appear in the cited excerpt",
              ]);
              expect(
                verify(line, "19:30", line, onFlyer, "2027-01-08", "schedule")
              ).toEqual([
                "Start time must appear in the cited excerpt",
                "Missing evidence for date",
              ]);
            }
      }
    );

    it("rejects the closing clock in styled digits, not a separately stated Start Time", () => {
      const range = "𝟭𝟲 a 𝟭𝟵.𝟰𝟱 (hora Arg.)";
      expect(verify(range, "19:45")).toEqual([
        "Start time must appear in the cited excerpt",
      ]);
      expect(verify(`${range}\nFunción 19:45`, "19:45")).toEqual([]);
    });

    it.each([
      ["Martes de 11 a 12.45", "2027-01-05", "11:00"],
      ["Martes de 11–12.45", "2027-01-05", "11:00"],
      ["Jueves de 17:35 a 20:10 (hora Arg.)", "2027-01-07", "17:35"],
      ["Lunes de 9 a 10:45 (hora Arg.)", "2027-01-04", "09:00"],
      ["Lunes a miércoles de 14.05 a 14:35", "2027-01-05", "14:05"],
      ["Martes de 08.12 a 11.12", "2027-01-05", "08:12"],
      ["Martes 08.12 a 11.12 (hora Argentina)", "2027-01-05", "08:12"],
      ["16 a 19 (hora Arg.)", "2027-01-08", "16:00"],
      ["de 16:05–24.00 (hora Argentina)", "2027-01-08", "16:05"],
      ["9.55-10:10 (hora Arg.)", "2027-01-08", "09:55"],
    ])("uses both clocks in %s to verify the start", (line, date, time) => {
      expect(verify(line, time, line, false, date)).toEqual([]);
      expect(verify(line, time, line.split(" (")[0], false, date)).toEqual([]);
      expect(verify(line, time, line, true, date)).toEqual([]);
    });

    it.each([
      ["Martes 08.12 a 11.12", "2027-01-05", "08:12"],
      ["Martes 10 a 12.45", "2027-01-05", "12:45"],
      ["Martes de 11 a 12.45", "2027-01-06", "11:00"],
      ["Lunes a miércoles 10 a 12.45", "2027-01-05", "10:00"],
      ["Martes de 17 a 16.55", "2027-01-05", "17:00"],
      ["Martes de 17 a 17.00", "2027-01-05", "17:00"],
      ["Martes de 17 a 24.01", "2027-01-05", "17:00"],
      ["Martes de 17 a 19:60", "2027-01-05", "17:00"],
      ["Martes de 17:60 a 19", "2027-01-05", "17:00"],
      ["16 a 19", "2027-01-08", "16:00"],
      ["16 a 19.45 (hora Chile)", "2027-01-08", "16:00"],
      ["16 a 19 hora Arg.", "2027-01-08", "16:00"],
      ["16 a 19 (hora Arg.)", "2027-01-08", "19:00"],
      ["16 a 19.45 (hora Arg.)", "2027-01-08", "19:45"],
      ["Inscripción:16 a 19.45 (hora Arg.)", "2027-01-08", "16:00"],
      ["16 a 19.45 (hora Arg.) para inscribirse", "2027-01-08", "16:00"],
      ["+40 16 a 19 (hora Arg.)", "2027-01-08", "16:00"],
    ])("does not take %s on %s as %s", (line, date, time) => {
      expect(verify(line, time, line, false, date)).toEqual([
        "Start time must appear in the cited excerpt",
      ]);
      expect(verify(line, time, line, true, date)).toEqual([
        "Start time must appear in the cited excerpt",
      ]);
    });

    it.each([
      ["Martes de 11 a 12.45", "Martes de 11", "11:00"],
      ["16 a 19 (hora Arg.)", "16", "16:00"],
      ["16 a 19 (hora Arg.)", "16 a 1", "16:00"],
    ])(
      "requires both complete clocks in the quote of %s",
      (line, quote, time) => {
        expect(verify(line, time, quote)).toEqual([
          "Start time must appear in the cited excerpt",
        ]);
      }
    );

    it("accepts a caption range with a separate calendar date on the retained flyer", () => {
      const flyer: Media = {
        id: eventId,
        observation_id: observationId,
        object_key: "synthetic.jpg",
        sha256: "a".repeat(64),
        content_type: "image/jpeg",
      };
      const range = "16 a 19";
      const caption = `Taller Sintético\r\nde ${range} (hora Arg.)`;
      const evidence = [
        {
          observation_id: observationId,
          fields: ["name", "date", "venue"] as const,
          excerpt: "Taller Sintético — 8 de enero de 2027 — Sala Azul",
          media_id: flyer.id,
        },
        {
          observation_id: observationId,
          fields: ["time"] as const,
          excerpt: range,
          media_id: null,
        },
      ];
      const input = {
        ...candidate(),
        date: "2027-01-08",
        time: "16:00",
        evidence,
      };
      expect(
        validateEvidence(input, [{ ...post, caption }], [flyer], now)
      ).toEqual([]);
      expect(
        validateEvidence(
          {
            ...input,
            evidence: [evidence[0], { ...evidence[1], media_id: flyer.id }],
          },
          [{ ...post, caption }],
          [flyer],
          now
        )
      ).toEqual(["Start time must appear in the cited excerpt"]);
    });

    it.each([
      ["Lunes a miércoles de 14 a 18 (hora Arg.)", "2027-04-22", "14:00"],
      ["Lunes a miércoles de 14 a 18 (hora Arg.)", "2027-04-18", "14:00"],
      ["Lunes a miércoles de 14 a 18 (hora Arg.)", "2027-04-19", "18:00"],
      ["Lunes a miércoles de 18 a 14 (hora Arg.)", "2027-04-19", "18:00"],
      ["Miércoles a lunes de 14 a 18", "2027-04-19", "14:00"],
      ["Lunes a viernes 14 a 18", "2027-04-19", "14:00"],
      ["Lunes a miércoles de 14 a 18 (hora Chile)", "2027-04-19", "14:00"],
      ["Lunes a miércoles de 14 a 18 hora Arg.", "2027-04-19", "14:00"],
      [
        "Lunes a miércoles de 14 a 18 (hora Arg.) para inscribirse",
        "2027-04-19",
        "14:00",
      ],
    ])("does not use %s on %s as %s", (line, date, time) => {
      expect(verify(line, time, line, false, date)).toEqual([
        "Start time must appear in the cited excerpt",
      ]);
    });

    it("requires the whole weekday span in the quote and no trailing words in the source", () => {
      const range = "Lunes a miércoles de 14 a 18";
      const date = "2027-04-21";
      const missing = ["Start time must appear in the cited excerpt"];
      expect(
        verify(range, "14:00", "miércoles de 14 a 18", false, date)
      ).toEqual(missing);
      expect(
        verify(
          `${range} (hora Arg.) para inscribirse`,
          "14:00",
          range,
          false,
          date
        )
      ).toEqual(missing);
    });

    it.each(["+ 40 jueves 18 a 19", "+40 jueves 18 a 19"])(
      "accepts the age label in %s without requiring it in the quote",
      (line) => {
        const date = "2027-01-14";
        expect(verify(line, "18:00", line, false, date)).toEqual([]);
        expect(verify(line, "18:00", "jueves 18 a 19", false, date)).toEqual(
          []
        );
        expect(verify(line, "18:00", line, true, date)).toEqual([]);
      }
    );

    it.each([
      ["+ 40 jueves 18 a 19", "2027-01-14", "19:00"],
      ["+40 jueves 18 a 19", "2027-01-15", "18:00"],
      ["$40 jueves 18 a 19", "2027-01-14", "18:00"],
      ["40 jueves 18 a 19", "2027-01-14", "18:00"],
      ["14/01 jueves 18 a 19", "2027-01-14", "18:00"],
      ["Inscripción hasta el jueves 18 a 19", "2027-01-14", "18:00"],
      ["Inscripción +40 jueves 18 a 19", "2027-01-14", "18:00"],
    ])(
      "does not treat %s on %s as age-labeled evidence for %s",
      (line, date, time) => {
        for (const quote of [line, "jueves 18 a 19"])
          expect(verify(line, time, quote, false, date)).toEqual([
            "Start time must appear in the cited excerpt",
          ]);
      }
    );

    it.each(["schedule", "duplicate"] as const)(
      "does not verify a calendar date from %s evidence",
      (dateEvidence) => {
        for (const [quote, time, date] of [
          ["Martes 10 a 12", "10:00", "2027-01-05"],
          ["Martes 10 a 12\r\n\r\nJueves 14 a 16", "10:00", "2027-01-05"],
          ["Lunes a miércoles de 14 a 18 (hora Arg.)", "14:00", "2027-04-19"],
          ["+ 40 jueves 18 a 19", "18:00", "2027-01-14"],
          ["Martes de 11 a 12.45", "11:00", "2027-01-05"],
          ["16:05 a 19 (hora Argentina)", "16:05", "2027-01-08"],
        ])
          for (const onFlyer of [false, true])
            expect(
              verify(quote, time, quote, onFlyer, date, dateEvidence)
            ).toEqual(["Missing evidence for date"]);
      }
    );

    it.each([
      ["+ 40 jueves 18 a 19", "40 jueves 18 a 19", "18:00", "2027-01-14"],
      [
        "Lunes a miércoles de 14 a 18 (hora Arg.)",
        "Lunes a miércoles de 14 a 18 (hora",
        "14:00",
        "2027-04-19",
      ],
    ])(
      "does not use a partial quote of %s as the calendar date",
      (line, quote, time, date) => {
        expect(verify(line, time, quote, false, date, "schedule")).toEqual([
          "Missing evidence for date",
        ]);
      }
    );

    it.each([
      ["Martes de 11 a 12.45", "11:00", "12.45"],
      ["16:05 a 19 (hora Argentina)", "16:05", "19"],
    ])(
      "does not use a cropped quote from %s as the date",
      (line, time, quote) => {
        expect(
          verify(line, time, line, false, "2027-01-05", "duplicate", quote)
        ).toEqual(["Missing evidence for date"]);
      }
    );

    it("rejects a date-only quote of the weekday and opening hour", () => {
      const schedule = "+40 jueves 18 a 19";
      expect(
        verify(
          schedule,
          "18:00",
          schedule,
          false,
          "2027-02-18",
          "duplicate",
          "jueves 18"
        )
      ).toEqual(["Missing evidence for date"]);
    });

    it("does not require a leading caption decoration in the exact quote", () => {
      expect(verify("📌 Martes 10 a 12", "10:00", "Martes 10 a 12")).toEqual(
        []
      );
    });

    it.each([
      ["10 a 12 de enero", "10:00"],
      ["Martes 10 a 12 de enero", "10:00", "Martes 10 a 12"],
      ["Martes del 10 al 12", "10:00"],
      ["📌 10 a 12", "10:00"],
      ["Martes 10 a 10", "10:00"],
      ["Martes 10–9", "10:00"],
      ["Martes 10 a 25", "10:00"],
      ["Martes -1 a 12", "01:00"],
      ["Martes 12 hs de anticipación", "12:00"],
      ["Martes 2 horas antes de la función", "02:00"],
      ["Reservá con 12 hs. de anticipación", "12:00"],
      ["Reservá 2 hs. antes de la función", "02:00"],
      ["Reservá 2 hs. previas al show", "02:00"],
      ["Retirar entradas 2 hs. antes", "02:00"],
      ["Boletería abre 1 h. antes.", "01:00"],
      ["Confirmar 12 hs. antes en puerta", "12:00"],
      ["Reservá 2 hs. previas", "02:00"],
      ["Reservá con una anticipación mínima de 12 hs", "12:00"],
      ["Miércoles 10 a 12", "10:00"],
      ["Martes 10 a 12 minutos", "10:00", "Martes 10 a 12"],
      ["Martes 10 a 12 pesos", "10:00"],
      ["Martes 10 a $12", "10:00"],
      ["Martes 10 a 12", "10:00", "10 a 12"],
      ["Martes 10 a 12", "10:00", "Martes 10"],
      ["Martes 10 a 12", "12:00"],
    ])(
      "does not verify %s as %s (quote: %s)",
      (line, time, excerpt?: string) => {
        expect(verify(line, time, excerpt)).toEqual([
          "Start time must appear in the cited excerpt",
        ]);
        if (!excerpt)
          expect(verify(line, time, line, true)).toEqual([
            "Start time must appear in the cited excerpt",
          ]);
      }
    );
  });

  it.each([
    ["time", "de 🕙 19 a 22 hrs", "19:00"],
    ["doors_time", "abrimos de 18 a 22 hrs", "18:00"],
    ["time", "𝟭𝟵 𝗵", "19:00"],
  ] as const)(
    "matches %s in the retained caption: %s",
    (field, excerpt, time) => {
      const quote = {
        ...candidate().evidence[0],
        fields: ["name", "date", "venue", field] as const,
        excerpt,
      };
      expect(
        validateEvidence(
          { ...candidate(), time: null, [field]: time, evidence: [quote] },
          [{ ...post, caption: excerpt }],
          [],
          now
        )
      ).toEqual([]);
    }
  );
  it("matches the cited clock occurrence, not a different line with equivalent Unicode spelling", () => {
    const excerpt = "𝟭𝟵 𝗵",
      caption = `Duración: ${excerpt}.\nShow: 19 h`;
    const quote = { ...candidate().evidence[0], excerpt };
    expect(
      validateEvidence(
        { ...candidate(), time: "19:00", evidence: [quote] },
        [{ ...post, caption }],
        [],
        now
      )
    ).toEqual(["Start time must appear in the cited excerpt"]);
  });
  it.each([
    ["time", "Start"],
    ["doors_time", "Door"],
  ] as const)(
    "does not verify %s from a closing hour without a separate clock",
    (field, label) => {
      const verify = (excerpt: string) =>
        validateEvidence(
          {
            ...candidate(),
            time: null,
            [field]: "22:00",
            evidence: [
              {
                ...candidate().evidence[0],
                fields: ["name", "date", "venue", field],
                excerpt,
              },
            ],
          },
          [{ ...post, caption: excerpt }],
          [],
          now
        );
      expect(verify("de 19 a 22")).toEqual([
        `${label} time must appear in the cited excerpt`,
      ]);
      expect(verify("de 🕙 19 a 22 hrs")).toEqual([
        `${label} time must appear in the cited excerpt`,
      ]);
      expect(verify("de 19 a 22. Horario: 22 hs")).toEqual([]);
      expect(verify("de 🕙 19 a 22 hrs. Horario: 22 hs")).toEqual([]);
    }
  );
  it.each([
    ["time", "Start"],
    ["doors_time", "Door"],
  ] as const)(
    "does not read the age threshold in Mayores de 18 a las 21 hrs as %s",
    (field, label) => {
      const excerpt = "Mayores de 18 a las 21 hrs";
      const quote = {
        ...candidate().evidence[0],
        fields: ["name", "date", "venue", field] as const,
        excerpt,
      };
      expect(
        validateEvidence(
          { ...candidate(), time: null, [field]: "18:00", evidence: [quote] },
          [{ ...post, caption: excerpt }],
          [],
          now
        )
      ).toEqual([`${label} time must appear in the cited excerpt`]);
    }
  );
  it("requires the full marked range and does not mistake a price or duration for a start", () => {
    const verify = (caption: string, excerpt = caption) =>
      validateEvidence(
        {
          ...candidate(),
          time: "19:00",
          evidence: [{ ...candidate().evidence[0], excerpt }],
        },
        [{ ...post, caption }],
        [],
        now
      );
    for (const [caption, excerpt] of [
      ["de 🕙 19 a 22 hrs", "de 🕙 19 a 22"],
      ["Precio de 🕙 19 a 22 hrs"],
      ["de 🕙 19 a 22 hrs de duración"],
    ]) {
      expect(verify(caption, excerpt)).toEqual([
        "Start time must appear in the cited excerpt",
      ]);
    }
  });
  it("does not use the range end as doors without an independent citation", () => {
    const range = "Horario: de 9 a 13 horas";
    const caption = `${post.caption}\n${range}\nPuertas: 13 horas`;
    const base = { ...candidate(), time: null, doors_time: "13:00" };
    const doorQuote = {
      observation_id: observationId,
      fields: ["doors_time"] as const,
      excerpt: range,
      media_id: null,
    };
    const verify = (excerpt: string) =>
      validateEvidence(
        { ...base, evidence: [...base.evidence, { ...doorQuote, excerpt }] },
        [{ ...post, caption }],
        [],
        now
      );
    expect(verify(range)).toEqual([
      "Door time must appear in the cited excerpt",
    ]);
    expect(verify("Puertas: 13 horas")).toEqual([]);
  });
  it.each(["20.11", "20.11 noviembre", "20.11.2026 hs"])(
    "does not read a dotted date as a clock: %s",
    (excerpt) => {
      const evidence = [
        {
          ...candidate().evidence[0],
          fields: ["name", "date", "venue", "doors_time"] as const,
          excerpt,
        },
      ];
      expect(
        validateEvidence(
          { ...candidate(), time: null, doors_time: "20:11", evidence },
          [{ ...post, caption: excerpt }],
          [],
          now
        )
      ).toContain("Door time must appear in the cited excerpt");
    }
  );
  it.each([
    ["9:30 p. m.", "21:30", "09:30"],
    ["9:30 p.\u00a0m.", "21:30", "09:30"],
    ["9:30 a.\u00a0m.", "09:30", "21:30"],
  ])("requires the start in its own quote: %s", (clock, correct, wrong) => {
    const excerpt = `Show ${clock}`;
    const evidence = [{ ...candidate().evidence[0], excerpt }];
    const posts = [{ ...post, caption: excerpt }];
    expect(
      validateEvidence(
        { ...candidate(), time: wrong, evidence },
        posts,
        [],
        now
      )
    ).toContain("Start time must appear in the cited excerpt");
    expect(
      validateEvidence(
        { ...candidate(), time: correct, evidence },
        posts,
        [],
        now
      )
    ).toEqual([]);
  });
  describe.each([
    ["time", "Show", "Start"],
    ["doors_time", "Puerta", "Door"],
  ] as const)("%s caption evidence", (field, label, reason) => {
    it.each([
      ["U+0020", " "],
      ["U+00A0", "\u00a0"],
      ["U+202F", "\u202f"],
    ])(
      "does not let an excerpt drop the caption clock meridiem (%s)",
      (_, space) => {
        const partial = `${label} 9:30`,
          full = `${partial} p.${space}m.`;
        const posts = [{ ...post, caption: `${post.caption}\r\n  ${full}  ` }];
        const evidence = (excerpt: string) => [
          {
            ...candidate().evidence[0],
            fields: ["name", "date", "venue", field] as const,
            excerpt,
          },
        ];
        const input = {
          ...candidate(),
          time: null,
          evidence: evidence(partial),
        };
        for (const time of ["09:30", "21:30"]) {
          expect(
            validateEvidence({ ...input, [field]: time }, posts, [], now)
          ).toContain(`${reason} time must appear in the cited excerpt`);
        }
        expect(
          validateEvidence(
            { ...input, [field]: "21:30", evidence: evidence(full) },
            posts,
            [],
            now
          )
        ).toEqual([]);
      }
    );
  });
  it("requires two separate clock tokens when the reported doors and start times are equal", () => {
    const evidence = (excerpt: string) => [
      {
        ...candidate().evidence[0],
        fields: ["name", "date", "venue", "time", "doors_time"] as const,
        excerpt,
      },
    ];
    const input = { ...candidate(), doors_time: "21:00" };
    const single = "Puertas:\n21 hs";
    const posts = [{ ...post, caption: single }];
    expect(
      validateEvidence(
        { ...input, evidence: [...evidence(single), ...evidence(single)] },
        posts,
        [],
        now
      )
    ).toContain(
      "Equal doors and start times need two separate clocks in the doors excerpt"
    );
    const both = `${single}\nShow: 9 PM`;
    expect(
      validateEvidence(
        { ...input, evidence: evidence(both) },
        [{ ...post, caption: both }],
        [],
        now
      )
    ).toEqual([]);
  });
  it("requires two separate clocks in an official-page quote when doors and start are equal", () => {
    const page = {
      kind: "official_page" as const,
      url: "https://teatro.example.org/obra",
      fields: ["time", "doors_time"] as const,
    };
    const input = { ...candidate(), doors_time: "21:00" };
    const reasons = (excerpt: string) =>
      validateEvidence(
        { ...input, evidence: [...input.evidence, { ...page, excerpt }] },
        [post],
        [],
        now
      );
    expect(reasons("Apertura de sala 21 hs")).toContain(
      "Equal doors and start times need two separate clocks in the doors excerpt"
    );
    expect(reasons("21:00 - 21:00")).toContain(
      "Equal doors and start times need two separate clocks in the doors excerpt"
    );
    expect(reasons("Apertura de sala 21 hs | Música a las 21")).toEqual([]);
    expect(
      separatelyCitedDoors(
        [
          {
            ...page,
            fields: ["time"],
            excerpt: "Empieza el lun. 23 de nov 2026 a las 21:00 - 21:00",
          },
        ],
        "21:00",
        [],
        true
      )
    ).toBe(false);
  });
  describe("same-date doors around midnight", () => {
    const missingDoorClock = "Door time must appear in the cited excerpt";
    const verify = (
      time: string | null,
      schedule: string,
      doors_time = "00:00"
    ) => {
      const caption = `Synthetic Jazz en Synthetic Venue — ${schedule}`;
      const input = {
        ...candidate(),
        date: "2026-12-20",
        time,
        doors_time,
        doors_date: "2026-12-20",
        evidence: [
          {
            observation_id: observationId,
            fields: [
              "name",
              "venue",
              "date",
              "doors_time",
              ...(time === null ? [] : (["time"] as const)),
            ] as const,
            excerpt: caption,
            media_id: null,
          },
        ],
      };
      return validateEvidence(input, [{ ...post, caption }], [], now);
    };

    it.each([
      ["01:30", "Sábado 19/12\nPuertas: 24 hs\nShow + Fiesta: 1:30hs", []],
      [
        "06:00",
        "Domingo 20/12\nPuertas: 24 hs\nShow + Fiesta: 06:00",
        [missingDoorClock],
      ],
      [
        "21:00",
        "Domingo 20/12\nPuertas: 24 hs\nShow + Fiesta: 21:00",
        [missingDoorClock],
      ],
      [null, "Domingo 20/12\nPuertas: 24 hs", [missingDoorClock]],
    ])("checks Puertas: 24 hs with start %s", (time, schedule, reasons) => {
      expect(verify(time, schedule)).toEqual(reasons);
    });

    it("rejects doors after a known start even when both times are after midnight", () => {
      expect(
        verify("00:15", "Domingo 20/12\nPuertas: 24 hs\nShow: 00:15", "00:30")
      ).toEqual(["Doors cannot follow the known start time", missingDoorClock]);
      expect(
        verify("00:15", "Domingo 20/12\nPuertas: 00:30\nShow: 00:15", "00:30")
      ).toEqual(["Doors cannot follow the known start time"]);
    });

    it("still requires two separate clocks when doors and start both fall at midnight", () => {
      expect(
        verify("00:00", "Sábado 19/12\nPuertas: 24 hs\nShow: 00:00")
      ).toEqual([
        "Equal doors and start times need two separate clocks in the doors excerpt",
      ]);
      expect(
        verify("00:00", "Domingo 20/12\nPuertas: 00:00\nShow: 00:00")
      ).toEqual([]);
    });
  });
  it("reads Puertas: 24 hs as midnight on the next calendar day when start is unknown", () => {
    const excerpt = "Puertas: 24 hs";
    const evidence = [
      {
        observation_id: observationId,
        fields: ["name", "venue", "date", "doors_time"] as const,
        excerpt,
        media_id: null,
      },
    ];
    const input = {
      ...candidate(),
      date: "2026-12-19",
      time: null,
      doors_time: "00:00",
      doors_date: "2026-12-20",
      evidence,
    };
    const posts = [{ ...post, caption: excerpt }];
    expect(validateEvidence(input, posts, [], now)).toEqual([]);
    expect(candidateDoors(input)).toBe("2026-12-20T03:00:00.000Z");
    const shortUnit = "Puertas: 24 h";
    expect(
      validateEvidence(
        { ...input, evidence: [{ ...evidence[0], excerpt: shortUnit }] },
        [{ ...post, caption: shortUnit }],
        [],
        now
      )
    ).toEqual([]);
    const yearEnd = "Boletería: 24:00";
    expect(
      validateEvidence(
        {
          ...input,
          date: "2026-12-31",
          doors_date: "2027-01-01",
          evidence: [{ ...evidence[0], excerpt: yearEnd }],
        },
        [{ ...post, caption: yearEnd }],
        [],
        now
      )
    ).toEqual([]);
    for (const doors_date of [undefined, "2026-12-18", "2026-12-21"]) {
      expect(
        validateEvidence({ ...input, doors_date }, posts, [], now)
      ).toContain("Door time must appear in the cited excerpt");
    }
    expect(
      validateEvidence(
        {
          ...input,
          time: "00:00",
          doors_time: undefined,
          doors_date: undefined,
          evidence: [
            { ...evidence[0], fields: ["name", "venue", "date", "time"] },
          ],
        },
        posts,
        [],
        now
      )
    ).toEqual(["Start time must appear in the cited excerpt"]);
    for (const range of ["de 19 a 24 hs", "de 🕙 19 a 24 hrs"]) {
      expect(
        validateEvidence(
          { ...input, evidence: [{ ...evidence[0], excerpt: range }] },
          [{ ...post, caption: range }],
          [],
          now
        )
      ).toEqual(["Door time must appear in the cited excerpt"]);
    }
  });
  const changeDeadline =
    "Los cambios pueden realizarse únicamente 24 horas antes de la fecha del evento";
  it.each([
    [changeDeadline, changeDeadline],
    [changeDeadline, "24 horas"],
    ["Emitimos el aviso 24 h después de la función", "24 h"],
    ["Emitimos el aviso 24 h. después de la función", "24 h"],
    ["Reservar con 24 hs de anticipación", "24 hs"],
    ["Reservá con una anticipación mínima de 24 horas"],
    ["Reservá con una anticipación mínima de 24 hs"],
    ["Reservá con una anticipación mínima de 24 hs", "24 hs"],
    ["Cancelaciones hasta 24 hs antes"],
    ["Cancelaciones hasta 24 hs", "24 hs"],
    ["Confirmamos en 24 hs", "24 hs"],
    ["Reservá con 24 hs", "24 hs"],
    ["Cambios durante las últimas 24 hs", "24 hs"],
    ["Reservá antes de 24:00", "24:00"],
    ...["24 horas", "24 hrs", "24.00 hs", "24:00 hrs", "24:00 hs"].map(
      (clock) => [`Puertas: ${clock}`]
    ),
  ])(
    "rejects unsupported next-day midnight evidence: %s (quote: %s)",
    (caption, excerpt = caption) => {
      const evidence = [
        {
          ...candidate().evidence[0],
          fields: ["name", "venue", "date", "doors_time"] as const,
          excerpt,
        },
      ];
      const input = {
        ...candidate(),
        date: "2026-12-19",
        time: null,
        doors_time: "00:00",
        doors_date: "2026-12-20",
        evidence,
      };
      expect(validateEvidence(input, [{ ...post, caption }], [], now)).toEqual([
        "Door time must appear in the cited excerpt",
      ]);
    }
  );
  it("requires an explicit doors date before 06:00 even when only doors are known", () => {
    const excerpt = "Synthetic Jazz, Puerta 00:30";
    const evidence = [
      {
        observation_id: observationId,
        fields: ["name", "venue", "date", "doors_time"] as const,
        excerpt,
        media_id: null,
      },
    ];
    const input = { ...candidate(), time: null, doors_time: "00:30", evidence };
    expect(
      validateEvidence(input, [{ ...post, caption: excerpt }], [], now)
    ).toContain("State doors_date for an after-midnight door time");
    expect(
      validateEvidence(
        { ...input, doors_date: "2026-11-21" },
        [{ ...post, caption: excerpt }],
        [],
        now
      )
    ).toEqual([]);
  });
  it.each([
    "Entradas a la venta desde el lunes",
    "Entradas a la venta desde el 15/11",
    "Entradas a la venta desde el 16/11 a las 15:00",
    "Entradas a la venta desde el 15/11 a las 16:00",
  ])("rejects an unstated or mismatched sale opening: %s", (excerpt) => {
    const evidence = [
      ...candidate().evidence,
      {
        observation_id: observationId,
        fields: ["offers_valid_from"] as const,
        excerpt,
        media_id: null,
      },
    ];
    const input = {
      ...candidate(),
      offers_valid_from: "2026-11-15T18:00:00.000Z",
      evidence,
    };
    expect(
      validateEvidence(
        input,
        [{ ...post, caption: `${post.caption}\n${excerpt}` }],
        [],
        now
      )
    ).toContain("Ticket-sale opening needs the stated calendar date and time");
  });
  it("requires a full sale-opening line and matches its local date and clock even without a sale keyword", () => {
    const excerpt = "Reserva anticipada: 15.11.2026 — 3:00 p. m.";
    const quote = {
      observation_id: observationId,
      fields: ["offers_valid_from"] as const,
      excerpt,
      media_id: null,
    };
    const postWithSale = { ...post, caption: `${post.caption}\n${excerpt}` };
    const input = {
      ...candidate(),
      offers_valid_from: "2026-11-15T18:00:00.000Z",
      evidence: [...candidate().evidence, quote],
    };
    expect(validateEvidence(input, [postWithSale], [], now)).toEqual([]);
    expect(
      validateEvidence(
        {
          ...input,
          evidence: [
            ...candidate().evidence,
            { ...quote, excerpt: "15.11.2026 — 3:00 p. m." },
          ],
        },
        [postWithSale],
        [],
        now
      )
    ).toContain(
      "Credit and sale-opening caption evidence must quote complete lines"
    );
  });
  it.each([
    ["organizer", "Pássline"],
    ["organizer", "Alternativa Teatral"],
    ["performers", "Tu Entrada"],
    ["organizer", "Entradas BA"],
    ["organizer", "entradasba.buenosaires.gob.ar"],
    ["performers", "passline.com"],
    ["performers", "Synthetic Venue"],
  ] as const)(
    "rejects an exact ticket-seller or venue name for %s: %s",
    (role, name) => {
      const excerpt = `Créditos: ${name}`;
      const evidence = [
        ...candidate().evidence,
        {
          observation_id: observationId,
          fields: [role],
          excerpt,
          media_id: null,
        },
      ];
      const input = {
        ...candidate(),
        evidence,
        ...(role === "organizer"
          ? { organizer: { name } }
          : { performers: [{ name }] }),
      };
      expect(
        validateEvidence(
          input,
          [{ ...post, caption: `${post.caption}\n${excerpt}` }],
          [],
          now
        )
      ).toContain(
        `A ticket seller or the venue itself cannot be credited as ${role}: ${name}`
      );
    }
  );
  it("does not reinterpret conditional admission as free", () => {
    expect(
      validateEvidence(
        { ...candidate(), price_kind: "conditional", price_ars: 0 },
        [post],
        [],
        now
      )
    ).toContain("Only a fixed price may set price_ars");
    expect(
      validateEvidence(
        { ...candidate(), price_kind: "conditional" },
        [post],
        [],
        now
      )
    ).toContain("Conditional admission needs its conditions");
  });
  it("requires retained matching evidence and a verified venue", () => {
    expect(validateEvidence(candidate(), [post], [], now)).toEqual([]);
    expect(
      validateEvidence(
        candidate(),
        [{ ...post, caption: "Different caption" }],
        [],
        now
      )
    ).toContain("Caption evidence must be an exact excerpt");
    expect(
      validateEvidence({ ...candidate(), venue_id: null }, [post], [], now)
    ).toContain("Venue must be resolved before publishing");
    expect(
      validateEvidence(
        { ...candidate(), artwork_media_id: eventId },
        [post],
        [],
        now
      )
    ).toContain("Artwork must come from the retained evidence");
  });
  it("counts official-page fields without changing the caption rule, and still needs a post", () => {
    const page = {
      kind: "official_page" as const,
      url: "https://teatro.example.org/obra",
      fields: ["date" as const, "time" as const],
      excerpt: "Lunes 23 noviembre 21:00",
    };
    const value = {
      ...candidate(),
      evidence: [
        {
          ...candidate().evidence[0],
          fields: ["name" as const, "venue" as const],
          excerpt: "Synthetic Jazz",
        },
        page,
      ],
    };
    expect(validateEvidence(value, [post], [], now)).toEqual([]);
    expect(
      validateEvidence(
        {
          ...value,
          evidence: [
            { ...value.evidence[0], excerpt: "Synthetic  Jazz" },
            page,
          ],
        },
        [post],
        [],
        now
      )
    ).toContain("Caption evidence must be an exact excerpt");
    expect(
      validateEvidence({ ...value, evidence: [page] }, [], [], now)
    ).toContain("At least one Instagram post must support the candidate");
    expect(() =>
      decodeCandidate({
        ...value,
        expected_revision: 0,
        evidence: [{ ...page, observation_id: observationId }],
      })
    ).toThrow();
  });
  it("does not accept another post's flyer as evidence", () => {
    const value = {
      ...candidate(),
      evidence: [{ ...candidate().evidence[0], media_id: eventId }],
    };
    const media: Media = {
      id: eventId,
      observation_id: id,
      object_key: "synthetic.jpg",
      sha256: "a".repeat(64),
      content_type: "image/jpeg",
    };
    expect(validateEvidence(value, [post], [media], now)).toContain(
      "Flyer evidence is not attached to this observation"
    );
  });
  it("links repeated promotions to the same occurrence without automatically changing its facts", () => {
    expect(decideMatch(candidate(), [existing], [], []).action).toBe("link");
    expect(decideMatch(candidate(), [existing], [], []).target?.id).toBe(
      eventId
    );
    expect(
      decideMatch(
        candidate(),
        [{ ...existing, starts_at: "2026-11-22T00:00:00Z" }],
        [],
        []
      ).action
    ).toBe("create");
  });
  it("holds same-day, same-venue titles only for an exact name or meaningful overlap", () => {
    const compare = (name: string, catalogName: string) =>
      decideMatch(
        { ...candidate(), name },
        [{ ...existing, name: catalogName, starts_at: "2026-11-21T01:00:00Z" }],
        [],
        []
      ).action;
    expect(
      compare("Una historia de Tokio", "La verdadera historia de Ricardo III")
    ).toBe("create");
    expect(compare("Ricardo III", "La verdadera historia de Ricardo III")).toBe(
      "held"
    );
    expect(compare("Eco", "Éco")).toBe("held");
    expect(compare("El Eco", "Eco")).toBe("held");
    expect(compare("The Blue Hour", "The Final Hour")).toBe("create");
    expect(compare("Una luz oscura", "Luz luz luz")).toBe("create");
  });
  it("holds a longer Catalog title when it contains the candidate’s sole meaningful title word", () => {
    const input = { ...candidate(), name: "El Lucero" };
    const other = {
      ...existing,
      name: "Lucero en vivo",
      starts_at: "2026-11-21T01:00:00Z",
    };
    expect(decideMatch(input, [other], [], []).action).toBe("held");
    expect(
      decideMatch(input, [{ ...other, name: "El Faro en vivo" }], [], []).action
    ).toBe("create");
    expect(decideMatch(input, [other], [], []).target).toBeNull();
  });
  it("points the daily review prompt to the runbook’s contrasting Catalog duplicate examples", () => {
    const promptUrl = new URL(
      "../../../../scripts/instagram-intake-agent/prompt.md",
      import.meta.url
    );
    const review = readFileSync(promptUrl, "utf8")
      .split("## Phase: review")[1]
      ?.split("## Phase: venues")[0];
    const link =
      /\]\((\.\.\/\.\.\/docs\/instagram-intake\.md)#catalog-duplicate-checks\)/u.exec(
        review ?? ""
      );
    expect(link?.[1]).toBe("../../docs/instagram-intake.md");
    const runbook = readFileSync(new URL(link![1], promptUrl), "utf8");
    const guidance = runbook
      .split("### Catalog duplicate checks\n")[1]
      ?.split("\n## ")[0];
    expect(guidance).toMatch(
      /Una historia de Tokio[^\n]+La verdadera historia de Ricardo III[^\n]+does not warrant a hold/u
    );
    expect(guidance).toMatch(
      /Ricardo III[^\n]+La verdadera historia de Ricardo III[^\n]+hold for review/u
    );
  });
  it("preserves event identity across a reschedule", () => {
    const rescheduled = {
      ...candidate(),
      intent: "update" as const,
      target_event_id: eventId,
      date: "2026-12-01",
    };
    expect(decideMatch(rescheduled, [existing], [eventId], [])).toEqual({
      action: "update",
      target: existing,
      reasons: [],
    });
  });
  it("separates explicitly evidenced showtimes even when they share a ticket page", () => {
    const second = {
      ...candidate(),
      time: "23:00",
      ticket_url: "https://tickets.example/show",
      distinct_occurrence: true,
      notes:
        "The retained flyer explicitly advertises two separate performances.",
    };
    expect(
      decideMatch(
        second,
        [{ ...existing, ticket_url: second.ticket_url }],
        [],
        []
      ).action
    ).toBe("create");
    expect(
      decideMatch({ ...second, distinct_occurrence: false }, [existing], [], [])
        .action
    ).toBe("held");
  });
  it("holds ambiguous matches, source conflicts and unresolved issues", () => {
    expect(
      decideMatch(candidate(), [existing, { ...existing, id }], [], []).action
    ).toBe("held");
    expect(
      decideMatch(
        candidate(),
        [
          {
            ...existing,
            name: "Synthetic Jazz with friends",
            starts_at: "2026-11-21T01:00:00Z",
          },
        ],
        [],
        []
      ).action
    ).toBe("held");
    expect(decideMatch(candidate(), [existing], [id, eventId], []).action).toBe(
      "held"
    );
    expect(
      decideMatch(candidate(), [], [], ["Rain date is conditional"]).action
    ).toBe("held");
  });
  it("keeps balanced parentheses in URLs and strips only extra wrapping parentheses", () => {
    const url = "https://tickets.example/show_(BA)",
      prefix = "https://tickets.example/show_(BA";
    const caption = `Reserva: (${url}).`;
    expect(citesTicketDestination(url, url, caption)).toBe(true);
    expect(citesTicketDestination(prefix, prefix, caption)).toBe(false);
    expect(citesTicketDestination(prefix, url, caption)).toBe(false);
  });
  it("finds complete scheme-less links without reading email addresses or unlisted bare domains as links", () => {
    expect(
      citesTicketDestination(
        "www.tickets.example/show",
        "https://tickets.example/show"
      )
    ).toBe(true);
    expect(
      citesTicketDestination(
        "passline.com/evento/x",
        "https://www.passline.com/evento/x"
      )
    ).toBe(true);
    expect(
      citesTicketDestination(
        "eventbrite.com.ar/evento/x",
        "https://eventbrite.com.ar/evento/x"
      )
    ).toBe(true);
    expect(
      citesTicketDestination(
        "entradasba.buenosaires.gob.ar/evento/x",
        "https://entradasba.buenosaires.gob.ar/evento/x"
      )
    ).toBe(true);
    expect(
      citesTicketDestination(
        "buenosaires.gob.ar/evento/x",
        "https://buenosaires.gob.ar/evento/x"
      )
    ).toBe(false);
    expect(
      citesTicketDestination(
        "passline.com/evento/x",
        "https://passline.com/evento/x",
        "hi@passline.com/evento/x"
      )
    ).toBe(false);
    expect(
      citesTicketDestination(
        "tickets.example/show",
        "https://tickets.example/show"
      )
    ).toBe(false);
  });
  it("keeps the Entradas BA hostname exact across post and official-page ticket evidence", () => {
    const url = "https://entradasba.buenosaires.gob.ar/evento/sintetico";
    const www = "https://www.entradasba.buenosaires.gob.ar/evento/sintetico";
    expect(citesTicketDestination(url, www)).toBe(false);
    expect(citesTicketDestination(www, url)).toBe(false);
    expect(
      citesTicketDestination(
        "entradasba.buenosaires.gob.ar/evento/sintetico",
        url
      )
    ).toBe(true);
    const page = {
      kind: "official_page" as const,
      url,
      fields: ["ticket"] as const,
      excerpt: "Entradas para la función",
    };
    expect(hasOfficialTicketEvidence([page], url)).toBe(true);
    expect(hasOfficialTicketEvidence([page], www)).toBe(false);
    expect(hasOfficialTicketEvidence([{ ...page, url: www }], url)).toBe(false);
    expect(ticketDestinationChanged(url, www)).toBe(true);
    expect(ticketDestinationChanged(www, `${www}/?utm_source=ig`)).toBe(false);
  });
  it("uses the same destination for a ticket rewrite and a complete quoted URL token", () => {
    const url = "https://tickets.example/replacement?session=late";
    const equivalent =
      "http://www.tickets.example/replacement/?session=late&utm_source=ig";
    expect(canonicalTicket(equivalent)).toBe(url);
    expect(ticketDestinationChanged(url, equivalent)).toBe(false);
    expect(
      ticketDestinationChanged(
        url,
        "https://www.tickets.example/replacement?session=early"
      )
    ).toBe(true);
    expect(
      citesTicketDestination(equivalent, url, `Reserva: (${equivalent}).`)
    ).toBe(true);
    expect(citesTicketDestination(url, url, `${url}-extra`)).toBe(false);
    expect(
      citesTicketDestination(
        "https://tickets.example/replacement",
        "https://tickets.example/replacement",
        "Reserva: https://tickets.example/replacement-extra"
      )
    ).toBe(false);
    expect(canonicalTicket("javascript:alert(1)")).toBeNull();
  });
});

describe("retained Instagram media boundary", () => {
  it("includes carousel slides instead of just the cover", () => {
    expect(
      mediaUrls({
        displayUrl: "cover",
        childPosts: [{ displayUrl: "first" }, { displayUrl: "second" }],
      })
    ).toEqual(["first", "second"]);
  });
  it.each([
    "http://scontent.cdninstagram.com/a",
    "https://cdninstagram.com.evil.test/a",
    "https://127.0.0.1/a",
    "https://user:pass@scontent.cdninstagram.com/a",
  ])("rejects unsafe destinations: %s", (url) => {
    expect(allowedInstagramMedia(url)).toBe(false);
  });
  it("bounds downloaded bytes and checks the image itself", async () => {
    const url = "https://scontent.cdninstagram.com/synthetic.jpg";
    const html = (async () =>
      new Response("<html>not an image</html>", {
        headers: { "content-type": "text/html" },
      })) as typeof fetch;
    await expect(fetchInstagramImage(url, html)).rejects.toThrow(
      "not an image (text/html)"
    );
    const oversized = (async () =>
      new Response("image", {
        headers: { "content-length": "10485761" },
      })) as typeof fetch;
    await expect(fetchInstagramImage(url, oversized)).rejects.toThrow(
      "over 10 MB"
    );
    const jpeg = (async (_input: unknown, init: RequestInit | undefined) => {
      expect(init?.redirect).toBe("manual");
      return new Response(new Uint8Array([255, 216, 255, 0]));
    }) as typeof fetch;
    expect((await fetchInstagramImage(url, jpeg)).object_key).toMatch(
      /^[a-f0-9]{64}\.jpg$/
    );
  });
  it("names why a download failed, and never follows a redirect", async () => {
    const url = "https://scontent.cdninstagram.com/synthetic.jpg";
    const answer = (response: Response) =>
      (async () => response) as unknown as typeof fetch;
    await expect(
      fetchInstagramImage(url, answer(new Response("no", { status: 403 })))
    ).rejects.toThrow("answered 403");
    await expect(
      fetchInstagramImage(
        url,
        answer(
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.test/x" },
          })
        )
      )
    ).rejects.toThrow("redirected");
    const timeout = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    await expect(fetchInstagramImage(url, timeout)).rejects.toThrow(
      "timed out after 15 s"
    );
    const refused = (async () => {
      throw Object.assign(new Error("Unable to connect"), {
        code: "ConnectionRefused",
      });
    }) as unknown as typeof fetch;
    await expect(fetchInstagramImage(url, refused)).rejects.toThrow(
      "Unable to connect (ConnectionRefused)"
    );
  });
});
