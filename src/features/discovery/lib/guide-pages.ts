import { Option } from "effect";

export type GuideLocale = "es" | "en";

export type GuidePath =
  | "/guia/teatro-independiente-buenos-aires"
  | "/guia/salas-musica-en-vivo-buenos-aires"
  | "/guia/agenda-cultural-gratis-buenos-aires"
  | "/en/guides/independent-theater-buenos-aires"
  | "/en/guides/buenos-aires-live-music-venues"
  | "/en/guides/free-culture-buenos-aires";

export interface GuideTableCell {
  readonly text: string;
  readonly href?: string;
}

export interface GuideTable {
  readonly caption: string;
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<GuideTableCell>>;
}

export interface GuideVenueCard {
  readonly name: string;
  readonly barrio: string;
  readonly note: string;
  readonly href: string;
}

export interface GuideSection {
  readonly id: string;
  readonly heading: string;
  readonly capsule?: string;
  readonly paragraphs: ReadonlyArray<string>;
  readonly table?: GuideTable;
  readonly venues?: ReadonlyArray<GuideVenueCard>;
}

export interface GuideSource {
  readonly label: string;
  readonly href: string;
  readonly domain: string;
}

export interface GuideDefinition {
  readonly path: GuidePath;
  readonly alternatePath: GuidePath;
  readonly lang: GuideLocale;
  readonly shortLabel: string;
  readonly title: string;
  readonly description: string;
  readonly heading: string;
  readonly intro: string;
  readonly publishedAt: string;
  readonly updatedAt: string;
  readonly updatedLabel: string;
  readonly parentHub: {
    readonly label: string;
    readonly href: string;
    readonly ctaLabel: string;
    readonly hubBannerTitle: string;
    readonly hubBannerCopy: string;
  };
  readonly sections: ReadonlyArray<GuideSection>;
  readonly sources: ReadonlyArray<GuideSource>;
}

export const GUIDE_PUBLISHED_AT = "2026-12-15";

export const guidePages: Readonly<Record<GuidePath, GuideDefinition>> = {
  "/guia/teatro-independiente-buenos-aires": {
    path: "/guia/teatro-independiente-buenos-aires",
    alternatePath: "/en/guides/independent-theater-buenos-aires",
    lang: "es",
    shortLabel: "Guía de teatro independiente",
    title: "Cómo funciona el teatro independiente en BA | BA Eventos",
    description:
      "Guía práctica del circuito off porteño: salas por barrio, entradas a la gorra, horarios y cartelera de teatro independiente esta semana.",
    heading: "Cómo funciona el teatro independiente en Buenos Aires",
    intro:
      "Buenos Aires concentra uno de los circuitos de teatro independiente más activos del mundo, repartido en salas chicas de barrio fuera de la calle Corrientes. En diciembre de 2026, BA Eventos sigue 849 cuentas de Instagram de salas y espacios culturales para reunir funciones semanales en un solo lugar.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Actualizado el 15 de diciembre de 2026",
    parentHub: {
      label: "Teatro",
      href: "/agenda/teatro",
      ctaLabel: "Ver cartelera de teatro esta semana",
      hubBannerTitle: "¿Primera vez en el circuito off porteño?",
      hubBannerCopy:
        "Leé la guía práctica sobre barrios, entradas a la gorra, horarios y salas independientes de Buenos Aires.",
    },
    sections: [
      {
        id: "diferencia-corrientes",
        heading:
          "¿Qué diferencia al teatro independiente del circuito comercial de calle Corrientes?",
        capsule:
          "El teatro independiente porteño funciona en salas pequeñas de 40 a 200 butacas gestionadas por cooperativas y artistas, con obras de dramaturgia local y entradas mucho más accesibles que los teatros comerciales de la avenida Corrientes.",
        paragraphs: [
          "Mientras las grandes salas comerciales concentran comedias de larga temporada y elencos televisivos sobre la avenida Corrientes, el circuito independiente (conocido como teatro off) se apoya en casas recicladas, clubes culturales y salas autogestivas financiadas por taquilla y fomentos públicos como PROTEATRO y el Instituto Nacional del Teatro.",
          "La mayoría de las obras independientes realizan entre una y dos funciones semanales en horarios fijos durante pocos meses, por lo que la cartelera cambia cada semana y muchas fechas se anuncian primero en redes sociales de cada sala.",
        ],
      },
      {
        id: "barrios-teatro",
        heading:
          "¿En qué barrios de Buenos Aires se concentran más salas independientes?",
        capsule:
          "Balvanera (zona Abasto) y Almagro concentran la mayor densidad de salas de teatro independiente en Buenos Aires, seguidos por San Nicolás, Chacarita, Villa Crespo y Palermo, todos conectados por subte y líneas de colectivo nocturnas.",
        paragraphs: [
          "En diciembre de 2026, el catálogo activo de BA Eventos registra la mayor oferta teatral en seis barrios porteños. Cada zona tiene un perfil propio y permite combinar una función con una cena o una charla después del estreno.",
        ],
        table: {
          caption:
            "Distribución de funciones teatrales activas por barrio en BA Eventos (diciembre de 2026)",
          columns: [
            "Barrio",
            "Funciones activas",
            "Perfil del circuito",
            "Agenda",
          ],
          rows: [
            [
              { text: "Balvanera (Abasto)" },
              { text: "25 funciones" },
              { text: "Epicentro histórico del teatro off y salas medianas" },
              { text: "Ver Balvanera", href: "/agenda/barrio/balvanera" },
            ],
            [
              { text: "Almagro" },
              { text: "15 funciones" },
              { text: "Casas culturales, cooperativas y dramaturgia nueva" },
              { text: "Ver Almagro", href: "/agenda/barrio/almagro" },
            ],
            [
              { text: "San Nicolás" },
              { text: "13 funciones" },
              {
                text: "Salas céntricas, ciclos públicos y espacios multidisciplinarios",
              },
              { text: "Ver San Nicolás", href: "/agenda/barrio/san-nicolas" },
            ],
            [
              { text: "Chacarita" },
              { text: "13 funciones" },
              { text: "Galpones culturales, humor, teatro físico y música" },
              { text: "Ver Chacarita", href: "/agenda/barrio/chacarita" },
            ],
            [
              { text: "Villa Crespo" },
              { text: "12 funciones" },
              {
                text: "Salas íntimas con bar, ciclos breves y teatro experimental",
              },
              { text: "Ver Villa Crespo", href: "/agenda/barrio/villa-crespo" },
            ],
            [
              { text: "Palermo" },
              { text: "9 funciones" },
              {
                text: "Salas independientes con programación estable de jueves a domingo",
              },
              { text: "Ver Palermo", href: "/agenda/barrio/palermo" },
            ],
          ],
        },
      },
      {
        id: "entradas-gorra",
        heading:
          "¿Cómo se sacan entradas y cómo funcionan las funciones a la gorra?",
        capsule:
          "La mayoría de las salas independientes venden entradas anticipadas por Alternativa Teatral, su propia boletería online o en puerta antes de la función. Las funciones a la gorra permiten reservar lugar y aportar un monto libre al terminar la obra.",
        paragraphs: [
          "En BA Eventos, las funciones con entrada gratuita confirmada aparecen separadas de los espectáculos **a la gorra**, porque a la gorra implica un aporte voluntario directo al elenco al finalizar la función (en efectivo o mediante transferencia a un alias de Mercado Pago).",
          "En salas de menos de 80 localidades, conviene reservar con 24 a 72 horas de anticipación para funciones de viernes y sábado. Llegar 15 a 20 minutos antes ayuda a elegir ubicación, ya que casi ninguna sala off asigna butacas numeradas.",
        ],
      },
      {
        id: "dias-horarios",
        heading: "¿Qué días y horarios conviene ir al teatro off en CABA?",
        capsule:
          "Las funciones de teatro independiente se concentran entre jueves y domingo, con horarios habituales entre las 20:00 y las 22:30. Los domingos por la tarde, entre las 17:00 y las 20:00, ofrecen una cartelera amplia con entradas más fáciles de conseguir.",
        paragraphs: [
          "A diferencia de otros países, Buenos Aires programa funciones tarde: una obra de viernes o sábado puede empezar a las 21:00 o a las 22:30, y varias salas incluso suman trasnoches a las 23:00.",
          "Si buscás propuestas para salir hoy mismo sin planear con semanas de margen, revisá la [agenda de hoy](/agenda/hoy) o la [cartelera del fin de semana](/agenda/fin-de-semana).",
        ],
      },
      {
        id: "salas-activas",
        heading: "Salas independientes para explorar en Buenos Aires",
        paragraphs: [
          "Cada espacio del directorio de BA Eventos reúne sus próximas funciones confirmadas, dirección, barrio y enlace directo a la publicación original. En diciembre de 2026, el directorio cubre 303 salas y centros culturales activos; estas salas teatrales muestran bien la variedad del circuito:",
        ],
        venues: [
          {
            name: "Teatro Picadero",
            barrio: "Balvanera",
            note: "Sala emblemática del pasaje Enrique Santos Discépolo con programación diaria de teatro y música.",
            href: "/lugares/teatro-picadero",
          },
          {
            name: "Teatro El Cubo",
            barrio: "Balvanera",
            note: "Espacio escénico en el corazón del Abasto con obras independientes, danza y teatro musical.",
            href: "/lugares/teatro-el-cubo",
          },
          {
            name: "Abasto Social Club",
            barrio: "Almagro",
            note: "Referente histórico del circuito off con dramaturgia contemporánea y ciclos de fin de semana.",
            href: "/lugares/abasto-social-club",
          },
          {
            name: "Hasta Trilce",
            barrio: "Almagro",
            note: "Teatro independiente con bar propio, música en vivo y varias funciones semanales.",
            href: "/lugares/hasta-trilce",
          },
          {
            name: "Fandango Teatro",
            barrio: "Villa Crespo",
            note: "Sala de barrio con ciclos independientes, comedia y funciones íntimas.",
            href: "/lugares/fandango-teatro",
          },
          {
            name: "Moscú Espacio Cultural",
            barrio: "Villa Crespo",
            note: "Sala y escuela teatral con producciones propias y dramaturgia porteña.",
            href: "/lugares/moscu-espacio-cultural",
          },
          {
            name: "El Método Kairós Teatro",
            barrio: "Palermo",
            note: "Dos salas activas con comedias, dramas breves y estrenos independientes.",
            href: "/lugares/el-metodo-kairos-teatro",
          },
          {
            name: "Teatro Estudio El Cuervo",
            barrio: "Monserrat",
            note: "Sala independiente fundada por el elenco El Cuervo con programación propia.",
            href: "/lugares/teatro-estudio-el-cuervo",
          },
        ],
      },
      {
        id: "donde-ver-cartelera",
        heading:
          "¿Dónde ver la cartelera actualizada de teatro independiente hoy?",
        capsule:
          "Podés consultar las obras y funciones de los próximos siete días en la agenda de teatro de BA Eventos, combinarla con agendas por barrio o entrada gratis, y hacer consultas específicas en el chat sin crear cuenta.",
        paragraphs: [
          "Explorá las funciones confirmadas en la [agenda de teatro independiente](/agenda/teatro), recorré el [directorio completo de salas](/lugares) o pedile recomendaciones por barrio y día al [chat bilingüe de BA Eventos](/chat).",
        ],
      },
    ],
    sources: [
      {
        label: "Instituto Nacional del Teatro",
        href: "https://inteatro.ar/",
        domain: "inteatro.ar",
      },
      {
        label: "PROTEATRO — Impulso Cultural GCBA",
        href: "https://buenosaires.gob.ar/cultura/impulso-cultural/proteatro",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Complejo Teatral de Buenos Aires",
        href: "https://complejoteatral.gob.ar/",
        domain: "complejoteatral.gob.ar",
      },
      {
        label: "Alternativa Teatral",
        href: "https://www.alternativateatral.com/",
        domain: "alternativateatral.com",
      },
    ],
  },

  "/en/guides/independent-theater-buenos-aires": {
    path: "/en/guides/independent-theater-buenos-aires",
    alternatePath: "/guia/teatro-independiente-buenos-aires",
    lang: "en",
    shortLabel: "Independent theater guide",
    title: "Independent theater in Buenos Aires: a guide | BA Eventos",
    description:
      "How Buenos Aires indie theater works: top neighborhoods, booking tickets, Spanish expectations, a la gorra pricing, and live weekly listings.",
    heading: "Independent theater in Buenos Aires: a practical guide",
    intro:
      "Buenos Aires runs one of the densest independent theater scenes anywhere, spread across small neighborhood rooms far from commercial Avenida Corrientes. As of December 2026, BA Eventos monitors 849 local Instagram accounts daily so visitors and residents can browse verified weekly showtimes in English or Spanish.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Updated December 15, 2026",
    parentHub: {
      label: "Independent theater",
      href: "/en/theater",
      ctaLabel: "Browse this week's theater listings",
      hubBannerTitle: "New to Buenos Aires independent theater?",
      hubBannerCopy:
        "Read our practical guide to teatro off neighborhoods, ticket booking, language expectations, and a la gorra shows.",
    },
    sections: [
      {
        id: "what-is-teatro-off",
        heading:
          "What makes Buenos Aires independent theater different from Avenida Corrientes?",
        capsule:
          "Buenos Aires independent theater, known locally as teatro off, takes place in intimate 40-to-200-seat neighborhood spaces run by artist cooperatives, offering original local writing and much lower ticket prices than commercial Avenida Corrientes playhouses.",
        paragraphs: [
          "Commercial theaters along Avenida Corrientes stage long-running comedies and celebrity casts. Independent spaces operate out of converted townhomes, cultural centers, and former workshops supported by box office revenue and public arts grants such as PROTEATRO and the Instituto Nacional del Teatro.",
          "Most indie productions perform only once or twice a week for a short run, which means the city's schedule shifts constantly and many small rooms announce dates primarily on Instagram.",
        ],
      },
      {
        id: "top-neighborhoods",
        heading:
          "Which Buenos Aires neighborhoods have the most independent theaters?",
        capsule:
          "Balvanera (around Abasto) and Almagro hold the highest concentration of independent theaters in Buenos Aires, followed by San Nicolás, Chacarita, Villa Crespo, and Palermo, with easy subway and bus connections across every corridor.",
        paragraphs: [
          "As of December 2026, BA Eventos tracks the largest share of upcoming theater dates across six neighborhoods, each pairing intimate stages with nearby cafes and late-night dining.",
        ],
        table: {
          caption:
            "Active theater listings by Buenos Aires neighborhood on BA Eventos (December 2026)",
          columns: [
            "Neighborhood",
            "Upcoming shows",
            "Local scene",
            "Live agenda",
          ],
          rows: [
            [
              { text: "Balvanera (Abasto)" },
              { text: "25 shows" },
              {
                text: "Historic heart of teatro off and mid-size independent stages",
              },
              { text: "Balvanera agenda", href: "/agenda/barrio/balvanera" },
            ],
            [
              { text: "Almagro" },
              { text: "15 shows" },
              {
                text: "Artist-run houses, experimental drama, and theater bars",
              },
              { text: "Almagro agenda", href: "/agenda/barrio/almagro" },
            ],
            [
              { text: "San Nicolás" },
              { text: "13 shows" },
              {
                text: "Downtown stages, public cycles, and multidisciplinary venues",
              },
              {
                text: "San Nicolás agenda",
                href: "/agenda/barrio/san-nicolas",
              },
            ],
            [
              { text: "Chacarita" },
              { text: "13 shows" },
              {
                text: "Warehouse cultural spaces, comedy, and physical theater",
              },
              { text: "Chacarita agenda", href: "/agenda/barrio/chacarita" },
            ],
            [
              { text: "Villa Crespo" },
              { text: "12 shows" },
              {
                text: "Cozy bar-theaters, short-run plays, and neighborhood studios",
              },
              { text: "Villa Crespo events", href: "/en/villa-crespo" },
            ],
            [
              { text: "Palermo" },
              { text: "9 shows" },
              {
                text: "Accessible independent venues with Thursday-to-Sunday runs",
              },
              { text: "Palermo events", href: "/en/palermo" },
            ],
          ],
        },
      },
      {
        id: "limited-spanish",
        heading:
          "Can you enjoy Buenos Aires independent theater with limited Spanish?",
        capsule:
          "Yes, if you pick physical theater, contemporary dance, clown, puppetry, circus, or music-driven performances, which rely on movement rather than dialogue. Dialogue-heavy plays are performed in fast Rioplatense Spanish without English subtitles.",
        paragraphs: [
          "Dialogue-driven Argentine plays rarely include surtitles, so beginners in Spanish usually have a better evening at visual performances, dance-theater, or live music in theater rooms.",
          "You can ask the [bilingual BA Eventos chat](/chat) for visual, dance, or music-led shows on a specific night, or pair theater districts with [live music in Buenos Aires](/en/live-music).",
        ],
      },
      {
        id: "tickets-and-a-la-gorra",
        heading: "How do you book tickets and pay for a la gorra shows?",
        capsule:
          "Most independent theaters sell tickets online through Alternativa Teatral or their own box office links, and accept walk-up cash or transfers when seats remain. A la gorra shows let you reserve a spot and pay what you can afterward.",
        paragraphs: [
          "On BA Eventos, strictly free events stay separated from **a la gorra** (pass-the-hat) performances so visitors know when performers expect a voluntary contribution after the curtain call. Bring Argentine peso bills if you do not have a local Mercado Pago account.",
          "Plan to arrive 15 to 20 minutes early because independent rooms almost always use general-admission seating, and Friday or Saturday nights frequently start at 21:00 or 22:30.",
        ],
      },
      {
        id: "notable-theaters",
        heading: "Independent theaters to explore across Buenos Aires",
        paragraphs: [
          "As of December 2026, BA Eventos lists 303 active cultural venues with direct schedule pages showing verified showtimes, street addresses, and source links. These eight rooms illustrate the breadth of Buenos Aires independent theater:",
        ],
        venues: [
          {
            name: "Teatro Picadero",
            barrio: "Balvanera",
            note: "Landmark theater off Avenida Corrientes staging acclaimed independent plays and concerts.",
            href: "/lugares/teatro-picadero",
          },
          {
            name: "Teatro El Cubo",
            barrio: "Balvanera",
            note: "Abasto stage programming independent drama, contemporary dance, and musical theater.",
            href: "/lugares/teatro-el-cubo",
          },
          {
            name: "Abasto Social Club",
            barrio: "Almagro",
            note: "Long-running indie venue focused on contemporary Argentine playwrights.",
            href: "/lugares/abasto-social-club",
          },
          {
            name: "Hasta Trilce",
            barrio: "Almagro",
            note: "Intimate independent theater and bar hosting plays and live music all week.",
            href: "/lugares/hasta-trilce",
          },
          {
            name: "Fandango Teatro",
            barrio: "Villa Crespo",
            note: "Neighborhood indie stage with comedy, drama, and intimate weekend runs.",
            href: "/lugares/fandango-teatro",
          },
          {
            name: "Moscú Espacio Cultural",
            barrio: "Villa Crespo",
            note: "Artist-run theater and workshop space with original local productions.",
            href: "/lugares/moscu-espacio-cultural",
          },
          {
            name: "El Método Kairós Teatro",
            barrio: "Palermo",
            note: "Two-room independent venue staging comedies, short runs, and new premieres.",
            href: "/lugares/el-metodo-kairos-teatro",
          },
          {
            name: "Teatro Estudio El Cuervo",
            barrio: "Monserrat",
            note: "Independent studio theater presenting repertory and original ensemble works.",
            href: "/lugares/teatro-estudio-el-cuervo",
          },
        ],
      },
      {
        id: "browse-calendar-english",
        heading:
          "Where can you browse this week's Buenos Aires theater calendar in English?",
        capsule:
          "You can browse upcoming independent plays, showtimes, neighborhoods, and direct source links in English on the BA Eventos theater agenda, updated daily from local venues without requiring sign-up.",
        paragraphs: [
          "Check live listings on [Independent theater in Buenos Aires](/en/theater), explore the full [Buenos Aires venues directory](/en/venues), or browse everything happening across the city on [Things to do this week](/en/this-week).",
        ],
      },
    ],
    sources: [
      {
        label: "Instituto Nacional del Teatro",
        href: "https://inteatro.ar/",
        domain: "inteatro.ar",
      },
      {
        label: "PROTEATRO — Buenos Aires City Cultural Grants",
        href: "https://buenosaires.gob.ar/cultura/impulso-cultural/proteatro",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Alternativa Teatral",
        href: "https://www.alternativateatral.com/",
        domain: "alternativateatral.com",
      },
    ],
  },

  "/guia/salas-musica-en-vivo-buenos-aires": {
    path: "/guia/salas-musica-en-vivo-buenos-aires",
    alternatePath: "/en/guides/buenos-aires-live-music-venues",
    lang: "es",
    shortLabel: "Guía de música en vivo",
    title: "Salas chicas para escuchar música en vivo en BA | BA Eventos",
    description:
      "Dónde ver recitales íntimos, jazz y ciclos indie en Buenos Aires por barrio, con salas activas, horarios y enlace a la agenda semanal.",
    heading: "Salas chicas para escuchar música en vivo en Buenos Aires",
    intro:
      "Más allá de los estadios y grandes arenas, la escena musical de Buenos Aires vive todas las noches en clubes de jazz, bares con escenario, salas indie y centros culturales de barrio. En diciembre de 2026, BA Eventos sigue 849 perfiles locales para reunir fechas confirmadas sin tener que buscar flyer por flyer.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Actualizado el 15 de diciembre de 2026",
    parentHub: {
      label: "Música en vivo",
      href: "/agenda/musica-en-vivo",
      ctaLabel: "Ver recitales y música en vivo esta semana",
      hubBannerTitle: "¿Buscás salas chicas y clubes de jazz en CABA?",
      hubBannerCopy:
        "Consultá la guía por barrio con salas activas, horarios reales de inicio y consejos para sacar entradas.",
    },
    sections: [
      {
        id: "donde-buscar-recitales",
        heading:
          "¿Dónde conviene buscar recitales en salas chicas y centros culturales de Buenos Aires?",
        capsule:
          "La mayoría de las salas chicas porteñas anuncian sus ciclos de jazz, indie, folklore y tango únicamente en Instagram o en boleterías propias. BA Eventos centraliza esa agenda diaria con horario, barrio, precio y enlace directo a la publicación original.",
        paragraphs: [
          "Las grandes ticketeras cubren estadios y recitales masivos, pero dejan afuera buena parte de la programación de clubes de jazz, cantinas culturales, salas autogestivas y centros culturales públicos como Usina del Arte o Palacio Libertad.",
          "En BA Eventos podés filtrar por [música en vivo](/agenda/musica-en-vivo), [jazz y jam sessions](/agenda/jazz) o [tango en vivo](/agenda/tango), siempre con enlace a la fuente verificada de cada fecha.",
        ],
      },
      {
        id: "barrios-musica-jazz",
        heading:
          "¿Qué barrios concentran más música en vivo y clubes de jazz en CABA?",
        capsule:
          "Palermo encabeza la oferta porteña de clubes de jazz y salas indie, seguido por San Telmo, Villa Crespo, Recoleta, Monserrat y Almagro, donde conviven bares íntimos, salas medianas de rock y orquestas típicas de tango.",
        paragraphs: [
          "En diciembre de 2026, el catálogo activo de BA Eventos muestra una concentración marcada en seis barrios que resumen los distintos sonidos de la ciudad.",
        ],
        table: {
          caption:
            "Escenas musicales y fechas activas por barrio en BA Eventos (diciembre de 2026)",
          columns: [
            "Barrio",
            "Fechas activas",
            "Estilos principales",
            "Agenda",
          ],
          rows: [
            [
              { text: "Palermo" },
              { text: "157 fechas" },
              {
                text: "Clubes de jazz, indie, electrónica íntima y rock en salas medianas",
              },
              { text: "Ver Palermo", href: "/agenda/barrio/palermo" },
            ],
            [
              { text: "San Telmo" },
              { text: "34 fechas" },
              {
                text: "Rock, soul, tango en vivo y conciertos en bares históricos",
              },
              { text: "Ver San Telmo", href: "/agenda/barrio/san-telmo" },
            ],
            [
              { text: "Villa Crespo" },
              { text: "28 fechas" },
              {
                text: "Indie porteño, canción de autor y centros culturales chicos",
              },
              { text: "Ver Villa Crespo", href: "/agenda/barrio/villa-crespo" },
            ],
            [
              { text: "Recoleta" },
              { text: "26 fechas" },
              {
                text: "Música de cámara, ciclos acústicos y auditorios gratuitos",
              },
              { text: "Ver Recoleta", href: "/agenda/barrio/recoleta" },
            ],
            [
              { text: "Monserrat" },
              { text: "21 fechas" },
              {
                text: "Conciertos culturales, tango, folklore y salas céntricas",
              },
              { text: "Ver Monserrat", href: "/agenda/barrio/monserrat" },
            ],
            [
              { text: "Almagro" },
              { text: "21 fechas" },
              {
                text: "Orquestas de tango contemporáneo, jazz y salas rockeras",
              },
              { text: "Ver Almagro", href: "/agenda/barrio/almagro" },
            ],
          ],
        },
      },
      {
        id: "clubes-de-jazz",
        heading:
          "¿Cómo funcionan los clubes de jazz y las jam sessions en Buenos Aires?",
        capsule:
          "Los clubes de jazz porteños suelen programar dos funciones por noche (alrededor de las 20:00 y las 22:30) con mesas para cenar o tomar algo, además de jam sessions abiertas entre semana donde músicos locales suben a improvisar.",
        paragraphs: [
          "Salas especializadas como Bebop Club, Thelonious Club y Virasoro Bar en Palermo funcionan con reserva anticipada por show (cada función se abona por separado) y ofrecen servicio de bar y cocina durante el concierto.",
          "Las jam sessions semanales —habituales de martes a jueves y en trasnoches— suelen cobrar una entrada más baja o modalidad a la gorra y ofrecen un formato directo para descubrir músicos activos de la escena local.",
        ],
      },
      {
        id: "horarios-recitales",
        heading:
          "¿A qué hora arrancan los recitales en salas independientes porteñas?",
        capsule:
          "Las puertas de la mayoría de las salas chicas abren entre las 20:00 y las 21:00, mientras que la banda principal suele subir entre las 21:30 y las 23:00; las trasnoches de viernes y sábado arrancan pasada la medianoche.",
        paragraphs: [
          "Los centros culturales públicos y auditorios gratuitos (como Usina del Arte o Palacio Libertad) respetan horarios más puntuales entre las 18:00 y las 20:00. En bares con escenario y salas indie, conviene revisar en cada ficha si el horario informado corresponde a apertura de puertas o inicio del show.",
        ],
      },
      {
        id: "salas-musica-activas",
        heading: "Salas de música en vivo y jazz activas en BA Eventos",
        paragraphs: [
          "Estas salas cuentan con agenda verificada y actualizada en BA Eventos (diciembre de 2026), con enlace directo a cada fecha y ubicación:",
        ],
        venues: [
          {
            name: "Bebop Club",
            barrio: "Palermo",
            note: "Referente porteño de jazz, soul, blues y funk con dos funciones casi todas las noches.",
            href: "/lugares/bebop-club",
          },
          {
            name: "Thelonious Club",
            barrio: "Palermo",
            note: "Club clásico de jazz con cuartetos locales, jam sessions y programación diaria.",
            href: "/lugares/thelonious-club",
          },
          {
            name: "Virasoro Bar",
            barrio: "Palermo",
            note: "Casa antigua dedicada al jazz íntimo y conciertos acústicos con mesas cerca del escenario.",
            href: "/lugares/virasoro-bar",
          },
          {
            name: "Café Vinilo",
            barrio: "San Cristóbal",
            note: "Sala con acústica cuidada para música popular argentina, folklore, jazz y canción de autor.",
            href: "/lugares/cafe-vinilo",
          },
          {
            name: "Club Atlético Fernández Fierro",
            barrio: "Almagro",
            note: "Galpón emblemático del tango contemporáneo y ciclos musicales independientes.",
            href: "/lugares/club-atletico-fernandez-fierro",
          },
          {
            name: "Niceto Club",
            barrio: "Palermo",
            note: "Sala clave para bandas indie, electrónica y recitales de formato mediano.",
            href: "/lugares/niceto-club",
          },
          {
            name: "La Trastienda",
            barrio: "San Telmo",
            note: "Escenario histórico de rock, pop, jazz y ciclos acústicos en el casco antiguo.",
            href: "/lugares/la-trastienda",
          },
          {
            name: "Ciudad Cultural Konex",
            barrio: "Balvanera",
            note: "Ex fábrica con patio al aire libre, percusión, recitales y festivales independientes.",
            href: "/lugares/ciudad-cultural-konex",
          },
        ],
      },
      {
        id: "ver-fechas-semana",
        heading: "¿Dónde consultar recitales para hoy y esta semana?",
        capsule:
          "La agenda de música en vivo de BA Eventos reúne recitales confirmados durante los próximos siete días en salas chicas y centros culturales de Buenos Aires, con agendas dedicadas a jazz, tango y eventos gratis.",
        paragraphs: [
          "Entrá a [Música en vivo en Buenos Aires](/agenda/musica-en-vivo), mirá los conciertos de [Jazz en vivo](/agenda/jazz) o recorré el [directorio completo de salas](/lugares) para seguir tus espacios favoritos.",
        ],
      },
    ],
    sources: [
      {
        label: "BA Música — Impulso Cultural GCBA",
        href: "https://buenosaires.gob.ar/cultura/impulso-cultural/bamusica",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Usina del Arte",
        href: "https://usinadelarte.ar/",
        domain: "usinadelarte.ar",
      },
      {
        label: "Palacio Libertad — Centro Cultural Domingo F. Sarmiento",
        href: "https://palaciolibertad.gob.ar/",
        domain: "palaciolibertad.gob.ar",
      },
    ],
  },

  "/en/guides/buenos-aires-live-music-venues": {
    path: "/en/guides/buenos-aires-live-music-venues",
    alternatePath: "/guia/salas-musica-en-vivo-buenos-aires",
    lang: "en",
    shortLabel: "Live music venues guide",
    title: "Small live music & jazz venues in Buenos Aires | BA Eventos",
    description:
      "A neighborhood guide to intimate jazz clubs, indie music rooms, and live cultural centers in Buenos Aires with weekly listings and tips.",
    heading: "Small live music and jazz venues in Buenos Aires",
    intro:
      "Beyond arena tours, Buenos Aires puts on live music every single night in intimate jazz clubs, indie concert rooms, tango halls, and free public cultural centers. As of December 2026, BA Eventos monitors 849 local Instagram accounts daily so you can find verified concerts in English without hunting through dozens of feeds.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Updated December 15, 2026",
    parentHub: {
      label: "Live music",
      href: "/en/live-music",
      ctaLabel: "Browse live music this week",
      hubBannerTitle: "Looking for small jazz clubs and indie venues?",
      hubBannerCopy:
        "Read our neighborhood-by-neighborhood guide to Buenos Aires live music rooms, realistic showtimes, and booking tips.",
    },
    sections: [
      {
        id: "where-to-hear-live-music",
        heading:
          "Where can you hear live music in small venues in Buenos Aires?",
        capsule:
          "Intimate live music in Buenos Aires spans dedicated jazz clubs in Palermo, rock and tango halls in San Telmo and Almagro, indie rooms in Villa Crespo, and free concert cycles at public spaces such as Usina del Arte and Palacio Libertad.",
        paragraphs: [
          "Unlike commercial stadium listings, small Buenos Aires music rooms rely on neighborhood calendars and direct venue ticketing. Checking a unified city calendar saves hours of cross-checking individual club schedules.",
          "Explore this week's live concerts on [Live music in Buenos Aires](/en/live-music) or filter specifically for [Live jazz and jam sessions](/en/jazz).",
        ],
      },
      {
        id: "best-neighborhoods-music",
        heading:
          "Which Buenos Aires neighborhoods are best for jazz and indie music?",
        capsule:
          "Palermo leads Buenos Aires for jazz clubs and mid-size indie venues, while San Telmo, Villa Crespo, Recoleta, Monserrat, and Almagro offer strong lineups of live tango orchestras, acoustic listening rooms, rock clubs, and free cultural center concerts.",
        paragraphs: [
          "As of December 2026, BA Eventos tracks the largest volume of upcoming live music dates across six central neighborhoods.",
        ],
        table: {
          caption:
            "Active live music volume by Buenos Aires neighborhood on BA Eventos (December 2026)",
          columns: [
            "Neighborhood",
            "Upcoming shows",
            "Musical strengths",
            "Live agenda",
          ],
          rows: [
            [
              { text: "Palermo" },
              { text: "157 shows" },
              {
                text: "Dedicated jazz clubs, indie bands, funk, and intimate live bars",
              },
              { text: "Palermo events", href: "/en/palermo" },
            ],
            [
              { text: "San Telmo" },
              { text: "34 shows" },
              {
                text: "Classic rock rooms, live tango, and historic music bars",
              },
              { text: "San Telmo events", href: "/en/san-telmo" },
            ],
            [
              { text: "Villa Crespo" },
              { text: "28 shows" },
              {
                text: "Independent Argentine bands, singer-songwriters, and small studios",
              },
              { text: "Villa Crespo events", href: "/en/villa-crespo" },
            ],
            [
              { text: "Recoleta" },
              { text: "26 shows" },
              {
                text: "Chamber music, acoustic recitals, and free cultural auditoriums",
              },
              { text: "Recoleta events", href: "/en/recoleta" },
            ],
            [
              { text: "Monserrat" },
              { text: "21 shows" },
              {
                text: "Tango, folklore, and downtown cultural center performances",
              },
              { text: "Monserrat agenda", href: "/agenda/barrio/monserrat" },
            ],
            [
              { text: "Almagro" },
              { text: "21 shows" },
              {
                text: "Contemporary tango orchestras, rock rooms, and neighborhood jams",
              },
              { text: "Almagro agenda", href: "/agenda/barrio/almagro" },
            ],
          ],
        },
      },
      {
        id: "showtimes-in-ba",
        heading:
          "What time do concerts and jazz sets usually start in Buenos Aires?",
        capsule:
          "Jazz clubs typically run two seated sets around 20:00 and 22:30, while indie rock and cultural-center gigs open doors between 20:00 and 21:00 with headliners starting between 21:30 and 23:00; weekend late shows often begin after midnight.",
        paragraphs: [
          "Public cultural venues such as Usina del Arte and Palacio Libertad start earlier and more punctually (typically 18:00 to 20:00). At independent bars and clubs, opening acts often fill the first hour after doors.",
          "Jazz rooms such as Bebop Club, Thelonious Club, and Virasoro Bar ticket each set separately and serve dinner and drinks at your table, so booking a few days ahead helps on Fridays and Saturdays.",
        ],
      },
      {
        id: "why-instagram-only",
        heading:
          "Why are so many Buenos Aires gigs only announced on Instagram?",
        capsule:
          "Small Argentine music venues and independent bands avoid expensive ticketing platforms and outdated websites, posting weekly flyers directly to Instagram stories and posts—often only three to seven days before a show.",
        paragraphs: [
          "That Instagram-first habit makes Buenos Aires live music notoriously hard to discover from Google Maps or international event apps. As of December 2026, BA Eventos tracks 849 active local venue accounts and extracts verified dates, times, prices, and neighborhood details into a single searchable schedule.",
        ],
      },
      {
        id: "featured-music-venues",
        heading: "Small live music and jazz rooms to check this week",
        paragraphs: [
          "Each of these Buenos Aires live music rooms has a live schedule page on BA Eventos with upcoming dates, street addresses, and source links:",
        ],
        venues: [
          {
            name: "Bebop Club",
            barrio: "Palermo",
            note: "Buenos Aires flagship jazz, soul, and blues club with two nightly sets.",
            href: "/lugares/bebop-club",
          },
          {
            name: "Thelonious Club",
            barrio: "Palermo",
            note: "Long-standing jazz room hosting local quartets and regular late jam sessions.",
            href: "/lugares/thelonious-club",
          },
          {
            name: "Virasoro Bar",
            barrio: "Palermo",
            note: "Intimate old-house jazz bar with close-up seating and acoustic sets.",
            href: "/lugares/virasoro-bar",
          },
          {
            name: "Café Vinilo",
            barrio: "San Cristóbal",
            note: "Listening-first room dedicated to Argentine folklore, jazz, and acoustic songwriters.",
            href: "/lugares/cafe-vinilo",
          },
          {
            name: "Club Atlético Fernández Fierro",
            barrio: "Almagro",
            note: "Industrial warehouse famous for contemporary tango orchestras and indie gigs.",
            href: "/lugares/club-atletico-fernandez-fierro",
          },
          {
            name: "Niceto Club",
            barrio: "Palermo",
            note: "Cornerstone venue for indie bands, electronic acts, and mid-size live shows.",
            href: "/lugares/niceto-club",
          },
          {
            name: "La Trastienda",
            barrio: "San Telmo",
            note: "Classic San Telmo concert hall for rock, jazz, and intimate acoustic tours.",
            href: "/lugares/la-trastienda",
          },
          {
            name: "Ciudad Cultural Konex",
            barrio: "Balvanera",
            note: "Converted factory hosting outdoor courtyard percussion nights and indie festivals.",
            href: "/lugares/ciudad-cultural-konex",
          },
        ],
      },
      {
        id: "tonights-listings",
        heading: "Where can you check tonight's live music and jazz lineup?",
        capsule:
          "Browse verified concerts for the next seven days on the BA Eventos English live music and jazz agendas, or ask the bilingual chat for a specific neighborhood, genre, or free show tonight.",
        paragraphs: [
          "Jump straight to [Live music in Buenos Aires](/en/live-music), [Live jazz and jam sessions](/en/jazz), [Things to do today](/en/things-to-do-today), or browse every active space in the [Venues directory](/en/venues).",
        ],
      },
    ],
    sources: [
      {
        label: "BA Música — Buenos Aires City Cultural Grants",
        href: "https://buenosaires.gob.ar/cultura/impulso-cultural/bamusica",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Usina del Arte",
        href: "https://usinadelarte.ar/",
        domain: "usinadelarte.ar",
      },
      {
        label: "Palacio Libertad — Domingo F. Sarmiento Cultural Center",
        href: "https://palaciolibertad.gob.ar/",
        domain: "palaciolibertad.gob.ar",
      },
    ],
  },

  "/guia/agenda-cultural-gratis-buenos-aires": {
    path: "/guia/agenda-cultural-gratis-buenos-aires",
    alternatePath: "/en/guides/free-culture-buenos-aires",
    lang: "es",
    shortLabel: "Guía de cultura gratis",
    title: "Cultura gratis en Buenos Aires: guía práctica | BA Eventos",
    description:
      "Centros culturales gratuitos, días sin entrada en museos, cómo funciona a la gorra y agenda cultural gratis actualizada de esta semana en BA.",
    heading: "Cultura gratis en Buenos Aires: cómo aprovecharla esta semana",
    intro:
      "Buenos Aires ofrece conciertos sinfónicos, muestras de arte contemporáneo, cineclubes y ferias sin cobrar entrada todos los días de la semana. En diciembre de 2026, BA Eventos registra 166 próximos eventos gratuitos confirmados en el catálogo, separados de las funciones a la gorra para que sepas exactamente qué esperar.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Actualizado el 15 de diciembre de 2026",
    parentHub: {
      label: "Gratis",
      href: "/agenda/gratis",
      ctaLabel: "Ver eventos gratis confirmados esta semana",
      hubBannerTitle: "¿Querés entender museos gratis y funciones a la gorra?",
      hubBannerCopy:
        "Leé la guía práctica sobre centros culturales gratuitos, reservas previas y barrios con más cultura sin entrada.",
    },
    sections: [
      {
        id: "centros-culturales-publicos",
        heading:
          "¿Qué centros culturales públicos ofrecen música, muestras y cine gratis en Buenos Aires?",
        capsule:
          "Usina del Arte en La Boca, Palacio Libertad en San Nicolás, Casa Nacional del Bicentenario en Recoleta y el Museo Nacional de Bellas Artes sostienen programación gratuita permanente de conciertos, muestras, cine y actividades familiares.",
        paragraphs: [
          "A la red pública nacional y de la Ciudad se suman espacios gratuitos gestionados por fundaciones y embajadas —como Arthaus, el Centro Cultural de España en Buenos Aires (CCEBA) y decenas de centros culturales barriales— que renuevan muestras y ciclos todas las semanas.",
          "La mayoría de las muestras son de ingreso libre por orden de llegada, mientras que los recitales en auditorios grandes suelen habilitar entradas gratuitas online 48 horas antes.",
        ],
      },
      {
        id: "diferencia-gratis-gorra",
        heading:
          "¿Cuál es la diferencia entre entrada gratis y función a la gorra?",
        capsule:
          "Entrada gratis significa acceso sin pago alguno (con ingreso libre o reserva online sin costo), mientras que a la gorra significa que no pagás al entrar pero los artistas pasan una gorra o alias al final para recibir un aporte voluntario.",
        paragraphs: [
          "Esta distinción importa para planificar salidas sin sorpresas. En BA Eventos, la sección [Planes gratis](/agenda/gratis) incluye únicamente actividades con gratuidad confirmada y deja aparte los espectáculos a la gorra.",
        ],
        table: {
          caption:
            "Modalidades de acceso gratuito y voluntario en la agenda cultural porteña",
          columns: ["Modalidad", "Qué esperar", "Cómo asegurar lugar"],
          rows: [
            [
              { text: "Entrada libre y gratuita" },
              {
                text: "Sin costo ni aporte al salir; habitual en muestras, ferias y plazas",
              },
              {
                text: "Ir directo dentro del horario de apertura (llegar temprano si hay cupo)",
              },
            ],
            [
              { text: "Gratis con reserva previa" },
              {
                text: "Sin costo, pero requiere entrada digital por capacidad de sala",
              },
              {
                text: "Reservar online apenas abre el cupo (generalmente 48 h antes)",
              },
            ],
            [
              { text: "A la gorra" },
              {
                text: "Sin entrada fija; se colabora con los artistas al terminar",
              },
              {
                text: "Reservar lugar si la sala es chica y llevar efectivo o Mercado Pago",
              },
            ],
          ],
        },
      },
      {
        id: "barrios-cultura-gratis",
        heading:
          "¿Qué barrios concentran más actividades culturales gratuitas en CABA?",
        capsule:
          "En diciembre de 2026, La Boca encabeza los eventos gratuitos de BA Eventos impulsado por Usina del Arte, seguido por Monserrat, San Nicolás, Palermo, Caballito, Villa Crespo y Recoleta.",
        paragraphs: [
          "El corredor céntrico y costero (La Boca, Monserrat y San Nicolás) concentra los grandes auditorios públicos con conciertos y muestras sin entrada. Hacia el oeste y el norte, Caballito (con el Anfiteatro del Parque Centenario), Palermo, Villa Crespo y Recoleta combinan ciclos al aire libre, ferias y galerías con entrada libre.",
          "Explorá la programación por zona en [La Boca](/agenda/barrio/la-boca), [San Nicolás](/agenda/barrio/san-nicolas), [Monserrat](/agenda/barrio/monserrat), [Caballito](/agenda/barrio/caballito) o en el [mapa de los 48 barrios](/agenda/barrios).",
        ],
      },
      {
        id: "dias-gratis-museos",
        heading: "¿Qué días son gratis los museos de Buenos Aires?",
        capsule:
          "El Museo Nacional de Bellas Artes mantiene entrada gratuita todos los días para todo el público, mientras que los museos dependientes de la Ciudad de Buenos Aires (Museos BA, incluido el Museo Moderno) ofrecen acceso gratuito los miércoles.",
        paragraphs: [
          "Los horarios y políticas de gratuidad para residentes y turistas pueden variar en feriados o inauguraciones nocturnas. Antes de salir, conviene confirmar el día vigente en los sitios oficiales de Museos BA, MNBA y Museo Moderno, y revisar nuestras [muestras y exposiciones activas](/agenda/muestras).",
        ],
      },
      {
        id: "espacios-gratis-activos",
        heading: "Espacios con programación gratuita activa en BA Eventos",
        paragraphs: [
          "Estos centros culturales y museos publican regularmente conciertos, ciclos de cine, muestras y actividades sin entrada en el directorio de BA Eventos:",
        ],
        venues: [
          {
            name: "Usina del Arte",
            barrio: "La Boca",
            note: "Usina eléctrica reciclada con conciertos gratuitos, muestras y programación familiar cada fin de semana.",
            href: "/lugares/usina-del-arte",
          },
          {
            name: "Arthaus",
            barrio: "San Nicolás",
            note: "Centro de arte contemporáneo en el microcentro con exposiciones gratuitas, cine y música.",
            href: "/lugares/arthaus",
          },
          {
            name: "Museo Moderno",
            barrio: "San Telmo",
            note: "Arte contemporáneo argentino e internacional con entrada gratuita los miércoles y actividades abiertas.",
            href: "/lugares/museo-moderno",
          },
          {
            name: "Casa Nacional del Bicentenario",
            barrio: "Recoleta",
            note: "Espacio público con muestras temáticas, charlas y proyecciones gratuitas.",
            href: "/lugares/casa-nacional-del-bicentenario",
          },
          {
            name: "CCEBA",
            barrio: "Recoleta",
            note: "Centro Cultural de España en Buenos Aires con muestras, literatura y ciclos sin costo.",
            href: "/lugares/centro-cultural-de-espana-en-buenos-aires",
          },
          {
            name: "Centro Cultural 25 de Mayo",
            barrio: "Villa Urquiza",
            note: "Histórico cine-teatro barrial con programación pública accesible y funciones gratuitas.",
            href: "/lugares/centro-cultural-25-de-mayo",
          },
        ],
      },
      {
        id: "planes-gratis-hoy",
        heading:
          "¿Dónde ver todos los planes gratis confirmados para esta semana?",
        capsule:
          "En la agenda de eventos gratis de BA Eventos encontrás actividades confirmadas sin entrada para los próximos siete días, incluido hoy, con horario, barrio y enlace directo a la publicación original de cada espacio.",
        paragraphs: [
          "Mirá la selección actualizada en [Planes gratis en Buenos Aires](/agenda/gratis), combiná tu recorrido con [Ferias en Buenos Aires](/agenda/ferias) y [Muestras de arte](/agenda/muestras), o preguntale por barrio y horario al [chat de BA Eventos](/chat).",
        ],
      },
    ],
    sources: [
      {
        label: "Museos BA — Gobierno de la Ciudad de Buenos Aires",
        href: "https://buenosaires.gob.ar/cultura/museos",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Museo Nacional de Bellas Artes (MNBA)",
        href: "https://www.bellasartes.gob.ar/",
        domain: "bellasartes.gob.ar",
      },
      {
        label: "Museo de Arte Moderno de Buenos Aires",
        href: "https://museomoderno.org/",
        domain: "museomoderno.org",
      },
      {
        label: "Palacio Libertad — Centro Cultural Domingo F. Sarmiento",
        href: "https://palaciolibertad.gob.ar/",
        domain: "palaciolibertad.gob.ar",
      },
      {
        label: "Usina del Arte",
        href: "https://usinadelarte.ar/",
        domain: "usinadelarte.ar",
      },
    ],
  },

  "/en/guides/free-culture-buenos-aires": {
    path: "/en/guides/free-culture-buenos-aires",
    alternatePath: "/guia/agenda-cultural-gratis-buenos-aires",
    lang: "en",
    shortLabel: "Free culture guide",
    title: "Free culture & 'a la gorra' in Buenos Aires | BA Eventos",
    description:
      "Where to find free concerts, cultural centers, and open museum days in Buenos Aires, plus how pay-what-you-can (a la gorra) shows work.",
    heading: "Free culture and 'a la gorra' events in Buenos Aires",
    intro:
      "Buenos Aires runs a remarkable calendar of free concerts, contemporary art exhibitions, film screenings, and weekend fairs every single week. As of December 2026, BA Eventos tracks 166 confirmed free upcoming events and keeps pay-what-you-can (a la gorra) shows clearly separated so travelers and locals always know the real cost.",
    publishedAt: GUIDE_PUBLISHED_AT,
    updatedAt: GUIDE_PUBLISHED_AT,
    updatedLabel: "Updated December 15, 2026",
    parentHub: {
      label: "Free events this week",
      href: "/en/free-events-this-week",
      ctaLabel: "Browse confirmed free events this week",
      hubBannerTitle: "Wondering how free museums and a la gorra work?",
      hubBannerCopy:
        "Read our guide to Buenos Aires public cultural centers, free museum days, and tipping norms for pass-the-hat shows.",
    },
    sections: [
      {
        id: "where-to-find-free-culture",
        heading:
          "Where can you find free cultural events in Buenos Aires every week?",
        capsule:
          "Public cultural centers such as Usina del Arte, Palacio Libertad, and Casa Nacional del Bicentenario host free concerts, exhibitions, and film screenings all week, complemented by free gallery openings, neighborhood fairs, and outdoor amphitheaters.",
        paragraphs: [
          "As of December 2026, the largest clusters of confirmed free listings on BA Eventos sit in La Boca (23 upcoming events, anchored by Usina del Arte), Monserrat (21), San Nicolás (17), Palermo (13), Caballito (12), Villa Crespo (10), and Recoleta (10).",
          "Walk-in galleries and fairs require no booking, while major auditorium concerts at public centers usually release free digital tickets 48 hours ahead.",
        ],
      },
      {
        id: "what-a-la-gorra-means",
        heading:
          "What does a la gorra mean in Buenos Aires, and how should you pay?",
        capsule:
          "A la gorra literally means passing the hat: admission is not fixed at the door, and audience members contribute a voluntary amount directly to the artists after the performance in cash or via a local Mercado Pago transfer.",
        paragraphs: [
          "Independent theater rooms, poetry nights, and small acoustic gigs frequently use **a la gorra** to keep culture accessible while still paying performers. Carrying small Argentine peso bills is helpful for visitors without a local bank app.",
        ],
        table: {
          caption:
            "How free and pay-what-you-can admission works across Buenos Aires cultural venues",
          columns: ["Admission type", "What to expect", "Best way to attend"],
          rows: [
            [
              { text: "Free walk-in" },
              {
                text: "Zero cost and no donation expected; common for museums, galleries, and fairs",
              },
              {
                text: "Show up during open hours; arrive early for popular concerts",
              },
            ],
            [
              { text: "Free with reservation" },
              {
                text: "Zero cost, but digital tickets control auditorium capacity",
              },
              {
                text: "Book online as soon as tickets open (typically 48 hours ahead)",
              },
            ],
            [
              { text: "A la gorra (pay what you can)" },
              {
                text: "No fixed ticket; artists collect voluntary contributions afterward",
              },
              {
                text: "Reserve a seat at small rooms and bring cash or Mercado Pago",
              },
            ],
          ],
        },
      },
      {
        id: "free-museums-and-centers",
        heading:
          "Which Buenos Aires museums and cultural centers have free admission?",
        capsule:
          "The Museo Nacional de Bellas Artes offers free admission every day for all visitors, while Buenos Aires City museums (Museos BA, including Museo Moderno) are free on Wednesdays, alongside free year-round access at Usina del Arte and Palacio Libertad.",
        paragraphs: [
          "Holiday hours and foreign-visitor ticket policies can change occasionally, so confirm exact hours on the official Museos BA, MNBA, or Museo Moderno websites before heading out. You can also check current gallery openings on [Art exhibitions in Buenos Aires](/en/art-exhibitions).",
        ],
      },
      {
        id: "how-ba-eventos-separates-free",
        heading:
          "How does BA Eventos separate strictly free events from a la gorra shows?",
        capsule:
          "BA Eventos includes only listings whose original venue post or ticket page confirms zero-cost entry on the Free Events hub, keeping a la gorra performances and unconfirmed prices separate on regular agendas.",
        paragraphs: [
          "That rule prevents budget travelers and locals from arriving at a venue expecting a free public program and finding a pass-the-hat indie set instead. Both types of events appear on neighborhood hubs such as [La Boca](/en/la-boca), [San Telmo](/en/san-telmo), and [Palermo](/en/palermo).",
        ],
      },
      {
        id: "featured-free-venues",
        heading: "Cultural centers and museums with regular free programs",
        paragraphs: [
          "Check live schedules, addresses, and upcoming free sessions on these active Buenos Aires venue pages:",
        ],
        venues: [
          {
            name: "Usina del Arte",
            barrio: "La Boca",
            note: "Converted brick power station offering free concerts, exhibitions, and weekend family programs.",
            href: "/lugares/usina-del-arte",
          },
          {
            name: "Arthaus",
            barrio: "San Nicolás",
            note: "Downtown contemporary art hub hosting free exhibitions, screenings, and live music.",
            href: "/lugares/arthaus",
          },
          {
            name: "Museo Moderno",
            barrio: "San Telmo",
            note: "Modern and contemporary art museum with free admission on Wednesdays and public talks.",
            href: "/lugares/museo-moderno",
          },
          {
            name: "Casa Nacional del Bicentenario",
            barrio: "Recoleta",
            note: "Public cultural center featuring free exhibitions, lectures, and cinema cycles.",
            href: "/lugares/casa-nacional-del-bicentenario",
          },
          {
            name: "CCEBA",
            barrio: "Recoleta",
            note: "Cultural Center of Spain in Buenos Aires with free visual arts and literary programs.",
            href: "/lugares/centro-cultural-de-espana-en-buenos-aires",
          },
          {
            name: "Centro Cultural 25 de Mayo",
            barrio: "Villa Urquiza",
            note: "Restored neighborhood theater staging public cycles and free community events.",
            href: "/lugares/centro-cultural-25-de-mayo",
          },
        ],
      },
      {
        id: "browse-free-this-week",
        heading: "Where can you browse confirmed free events this week?",
        capsule:
          "Visit the BA Eventos Free Events hub to see confirmed zero-cost concerts, gallery shows, markets, and talks across Buenos Aires over a seven-day window starting today, with times and venue links.",
        paragraphs: [
          "Browse [Free events in Buenos Aires this week](/en/free-events-this-week), check weekend craft and book fairs on [Markets and fairs](/en/markets), or ask the [bilingual BA Eventos chat](/chat) for free plans in any neighborhood.",
        ],
      },
    ],
    sources: [
      {
        label: "Museos BA — Buenos Aires City Museums",
        href: "https://buenosaires.gob.ar/cultura/museos",
        domain: "buenosaires.gob.ar",
      },
      {
        label: "Museo Nacional de Bellas Artes (MNBA)",
        href: "https://www.bellasartes.gob.ar/",
        domain: "bellasartes.gob.ar",
      },
      {
        label: "Museo de Arte Moderno de Buenos Aires",
        href: "https://museomoderno.org/",
        domain: "museomoderno.org",
      },
      {
        label: "Palacio Libertad — Domingo F. Sarmiento Cultural Center",
        href: "https://palaciolibertad.gob.ar/",
        domain: "palaciolibertad.gob.ar",
      },
      {
        label: "Usina del Arte",
        href: "https://usinadelarte.ar/",
        domain: "usinadelarte.ar",
      },
    ],
  },
};

export const guidePaths = Object.keys(guidePages) as ReadonlyArray<GuidePath>;

export function getGuideByPath(path: string): Option.Option<GuideDefinition> {
  if (!Object.hasOwn(guidePages, path)) {
    return Option.none();
  }
  return Option.some(guidePages[path as GuidePath]);
}

export function getGuideByParentHub(
  parentHubPath: string
): Option.Option<GuideDefinition> {
  return Option.fromNullishOr(
    Object.values(guidePages).find(
      (guide) => guide.parentHub.href === parentHubPath
    )
  );
}

export function getRelatedGuides(
  guide: GuideDefinition
): ReadonlyArray<GuideDefinition> {
  return Object.values(guidePages).filter(
    (candidate) =>
      candidate.lang === guide.lang && candidate.path !== guide.path
  );
}
