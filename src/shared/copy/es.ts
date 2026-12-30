/**
 * Rioplatense Spanish (`es-AR`, vos) UI and cross-surface copy catalog.
 * English parity is enforced at compile time by `en.ts` (`satisfies`) and in
 * CI by `src/shared/copy/copy.test.ts`.
 */
export const UI_MESSAGES_ES = {
  chat_helpfulness_question: "¿Te sirvió esta respuesta?",
  chat_helpfulness_yes: "Me sirvió",
  chat_helpfulness_no: "No me sirvió",
  chat_helpfulness_thanks: "Gracias por tu opinión.",
  nav_new_chat: "Nuevo chat",
  nav_ask_chat: "Preguntar en el chat",
  nav_chat_short: "Chat",
  nav_home: "Inicio",
  nav_about: "Qué es BA Eventos",
  nav_section_agenda: "Agenda",
  nav_section_follow: "Seguí y app",
  nav_open_menu: "Abrir menú",
  nav_close_menu: "Cerrar menú",
  nav_mobile_menu: "Menú principal",
  nav_instagram: "Instagram",
  nav_telegram: "Telegram",
  nav_saved: "Eventos guardados",
  nav_settings: "Perfil",
  nav_account: "Cuenta",
  nav_sign_in: "Entrar",
  nav_switch_language: "EN: Ver en inglés",
  nav_my_saved_events: "Mis eventos guardados",
  nav_privacy: "Privacidad",
  nav_feedback: "Comentarios",
  nav_skip_to_content: "Ir al contenido principal",
  dialog_close: "Cerrar",
  feedback_prompt: "Escribinos",
  feedback_description:
    "¿Falta una sala, viste un dato mal o tenés una idea para la agenda? Leemos cada mensaje.",
  feedback_reply_note_prefix: "¿Querés respuesta? Escribinos a ",
  feedback_label: "Tu mensaje",
  feedback_placeholder:
    "Ej: falta la agenda de [sala], el filtro de barrio no me mostró…",
  feedback_cancel: "Cancelar",
  feedback_sending: "Enviando…",
  feedback_send: "Enviar comentario",
  feedback_error:
    "No pudimos enviar tu mensaje ahora. Probá de nuevo en un momento.",
  feedback_thanks: "¡Gracias!",
  feedback_thanks_description: "Recibimos tu mensaje y lo vamos a leer pronto.",
  auth_signed_in_as: "Sesión iniciada como",
  auth_sign_out: "Cerrar sesión",
  auth_signing_out: "Cerrando sesión...",
  auth_sign_in: "Iniciar sesión",
  login_welcome: "Guardá tus planes de Buenos Aires",
  login_subtitle: "Guardá eventos y retomá tus chats en cualquier dispositivo.",
  login_email: "Email",
  login_email_placeholder: "vos@email.com",
  login_email_invalid: "Ingresá un email con formato nombre@dominio.com.",
  login_magic_submit: "Enviar enlace",
  login_magic_description:
    "Gratis y sin contraseña. Te mandamos un enlace de un solo uso; sin spam y nunca vendemos tu email.",
  login_check_email: "Revisá tu email",
  login_magic_sent:
    "Te mandamos un enlace a {email}. Vence en 15 minutos; si no lo ves, revisá spam o promociones.",
  login_send_another: "Enviar otro enlace",
  login_google_submit: "Continuar con Google",
  login_google_reassurance:
    "La forma más rápida. Nunca publicamos nada en tu nombre ni vendemos tus datos.",
  login_keep_browsing: "Seguir explorando sin cuenta",
  login_or: "o",
  auth_error_magic_link_send:
    "No pudimos mandar el enlace ahora. Revisá tu email y probá de nuevo en un momento.",
  auth_error_google:
    "No pudimos conectar con Google ahora. Probá de nuevo o entrá con tu email.",
  auth_error_email_unverified:
    "Google no confirmó esta dirección de email. Probá entrar con un enlace a tu email.",
  auth_error_rate_limited:
    "Hiciste varios intentos seguidos. Esperá un minuto y probá de nuevo.",
  home_title: "Descubrí Buenos Aires",
  home_filter_nav: "Filtrar eventos",
  home_filter_weekend: "Este finde",
  home_filter_music: "Música",
  home_filter_theater: "Teatro",
  event_kind_music: "Música",
  event_kind_theater: "Teatro",
  event_kind_exhibition: "Muestra",
  event_kind_fair: "Feria",
  event_kind_workshop: "Taller",
  event_kind_literature: "Literatura",
  event_kind_film: "Cine",
  event_kind_dance: "Danza",
  event_kind_talk: "Charla",
  event_kind_guided_visit: "Visita guiada",
  event_kind_festival: "Festival",
  event_category_music: "Música",
  event_category_arts: "Arte y cultura",
  event_category_food: "Gastronomía",
  event_category_social: "Social",
  event_category_sports: "Deportes",
  event_category_festival: "Festival",
  home_empty_today:
    "Todavía no encontramos nada para hoy. Esto es lo que viene.",
  home_empty_weekend:
    "Todavía no encontramos nada para este finde. Esto es lo que viene.",
  home_empty_free:
    "Todavía no encontramos eventos gratis para esta semana. Podés ver la agenda completa o buscar opciones a la gorra en el chat.",
  home_empty_category:
    "Todavía no encontramos eventos de esta categoría para esta semana. Mirá toda la agenda o preguntale al chat por próximas fechas.",
  home_empty_feed:
    "No pudimos cargar la agenda ahora. Probá recargar en un momento.",
  home_empty_clear_filter: "Ver toda la agenda",
  events_search_heading: "Resultados para «{query}»",
  events_search_loading: "Buscando en los próximos destacados…",
  events_search_empty:
    "No encontramos coincidencias con «{query}» entre los próximos destacados. Mirá toda la agenda o preguntale al chat.",
  home_show_more: "Ver más",
  home_showing_count: "Mostrando {shown} de {total}",
  home_back_to_top: "Volver arriba",
  home_price_pay_what_you_can: "A la gorra",
  home_view_post: "Ver post",
  home_view_post_for_event: "Ver post de {name}",
  home_view_event: "Ver evento",
  home_view_event_named: "Ver evento: {name}",
  home_ask: "Preguntar",
  home_ask_event: "Preguntar sobre {name}",
  home_glossary_gorra:
    "A la gorra: no hay entrada fija. Al final pasan la gorra y dejás lo que puedas.",
  home_glossary_pena:
    "Peña: una noche de música folklórica, casi siempre con comida y a veces con baile.",
  home_glossary_variete:
    "Varieté: una función con varios números cortos, como música, humor, circo o poesía.",
  home_glossary_jam: "Jam: músicos que se suman a tocar sin ensayo previo.",
  home_glossary_mic:
    "Micrófono abierto: cualquiera puede anotarse para leer, tocar o actuar un rato.",
  home_chat_heading: "Buscá por barrio, día o plan",
  home_follow_heading: "Seguí la agenda",
  home_follow_instagram: "Selección diaria de hoy y el finde en Instagram",
  home_happening_soon_prompt: "Contame sobre {name}",
  home_composer_label: "Contame qué estás buscando",
  landing_nav_label: "Navegación principal",
  install_app: "Instalar app",
  install_hint: "Agregá BA Eventos a tu pantalla de inicio",
  install_hint_add: "Agregar",
  install_hint_dismiss: "Cerrar aviso de instalación",
  telegram_use_bot: "Preguntá qué hay hoy directo desde Telegram",
  telegram_open_bot: "Abrir bot de Telegram",
  telegram_start_description: "Sin abrir el navegador.",
  telegram_external_link: "(se abre en una pestaña nueva)",
  install_ios_title: "Agregá BA Eventos a tu pantalla de inicio",
  install_ios_description:
    "Tocá Compartir y después Agregar a pantalla de inicio.",
  install_ios_step_one: "Tocá el botón Compartir.",
  install_ios_view_more: "Si aparece, tocá Ver más.",
  install_ios_step_two: "Elegí Agregar a pantalla de inicio y tocá Agregar.",
  install_close: "Cerrar",
  landing_meta_title: "BA Eventos: cultura independiente en Buenos Aires",
  landing_meta_description:
    "Teatro, música en salas chicas, ferias, poesía y centros culturales de Buenos Aires, sacados de lo que publican las propias salas.",
  landing_title: "Cultura independiente en Buenos Aires, hoy y esta semana",
  home_intro_subtitle:
    "Teatro, música en salas chicas, ferias y poesía. Revisamos {venues} todos los días.",
  home_chat_placeholder: "Ej: jazz en Villa Crespo, teatro hoy o algo gratis…",
  home_tomorrow: "Mañana",
  home_ongoing: "En curso",
  landing_today: "Hoy",
  landing_instagram_aria:
    "BA Eventos en Instagram (se abre en una pestaña nueva)",
  landing_submit: "Buscar eventos",
  chat_placeholder: "Pedí por barrio, día o plan…",
  chat_send: "Enviar mensaje",
  chat_input_label: "Mensaje para BA Eventos",
  chat_stop_response: "Detener respuesta",
  chat_response_stopped: "Respuesta detenida",
  chat_error_generic: "No pudimos terminar",
  chat_error_interrupted:
    "Se cortó la respuesta antes de terminar. Probá reintentar.",
  chat_error_rate_limited_short:
    "Mandaste varios mensajes seguidos. Esperá un momento y volvé a preguntar, o seguí mirando la agenda.",
  chat_error_connection:
    "No pudimos completar la respuesta por un problema de conexión. Probá reintentar.",
  chat_loading_conversation: "Abriendo la conversación…",
  chat_retry_needed: "Respuesta interrumpida",
  chat_retry: "Reintentar",
  chat_dismiss_notice: "Cerrar aviso",
  chat_messages_label: "Mensajes del chat",
  chat_thinking: "Pensando",
  chat_status_preparing: "Leyendo tu pregunta…",
  chat_status_thinking: "Pensando…",
  chat_status_searching: "Buscando en la agenda…",
  chat_status_looking_up: "Buscando contexto…",
  chat_status_composing: "Armando recomendaciones…",
  chat_status_persisting: "Casi listo…",
  chat_status_error: "Algo salió mal",
  chat_empty_subtitle:
    "Combiná barrio, día, presupuesto o clima — o pedí cómo llegar a cualquier sala.",
  chat_prompt_surprise_label: "Sorprendeme esta noche",
  chat_prompt_surprise_query: "Sorprendeme con algo bueno para esta noche",
  chat_asking_about: "Preguntando por",
  chat_pinned_heading: "¿Qué querés saber?",
  chat_pinned_subtitle:
    "Escribí tu pregunta o elegí un atajo para este evento.",
  chat_pinned_placeholder: "Preguntá lo que quieras sobre {name}…",
  chat_pinned_dismiss: "Quitar evento seleccionado",
  chat_pinned_chip_details_label: "Contame de qué va",
  chat_pinned_chip_directions_label: "¿Cómo llego?",
  chat_pinned_chip_directions_query: "¿Cómo llego a {name}?",
  chat_pinned_chip_similar_label: "Planes parecidos cerca",
  chat_pinned_chip_similar_query: "Mostrame planes parecidos cerca de {name}",
  chat_directions_title: "Cómo llegar al evento",
  chat_directions_from: "Desde {origin}",
  chat_open_google_maps: "Abrir en Google Maps",
  chat_open_transit_maps: "Ver cómo llegar en Google Maps",
  chat_venue_website: "Sitio web",
  chat_venue_listings: "Ver agenda del lugar",
  chat_rate_limit:
    "Llegaste al máximo de mensajes por ahora ({count} por hora). Volvé a escribirnos después de las {time}, o seguí mirando la agenda.",
  chat_conversation_not_found: "No se pudo encontrar esta conversación.",
  chat_guest_conversation_not_found:
    "Las conversaciones como invitado se guardan solo en el navegador donde se crearon. Esta conversación no está disponible acá.",
  chat_start_new_chat: "Empezar un nuevo chat",
  chat_history: "Historial",
  chat_untitled: "Chat sin título",
  chat_dictate: "Dictar mensaje",
  chat_stop_dictating: "Detener dictado",
  chat_dictate_unsupported:
    "El reconocimiento de voz no es compatible con este navegador",
  chat_dictate_permission:
    "El navegador bloqueó el micrófono. Activá el permiso en la configuración para dictar.",
  chat_dictate_install_error:
    "El reconocimiento de voz no está disponible en este momento",
  saved_title: "Eventos guardados",
  saved_back: "Volver a la agenda",
  saved_sign_in_cta: "Iniciar sesión para guardar eventos",
  saved_none: "Ningún evento guardado aún",
  saved_count: "{count} evento guardado",
  saved_count_plural: "{count} eventos guardados",
  saved_loading: "Cargando eventos guardados...",
  saved_upcoming: "Próximos",
  saved_past: "Pasados",
  saved_no_upcoming: "Sin eventos próximos",
  saved_no_past: "Sin eventos pasados",
  saved_no_upcoming_desc:
    "No tenés eventos próximos guardados. Descubrí nuevos eventos para agregar a tu lista.",
  saved_no_past_desc: "No tenés eventos pasados en tu lista guardada.",
  saved_empty_title: "Todavía no guardaste eventos",
  saved_empty_desc:
    "Guardá los planes que te interesen para tener fechas, horarios y links a mano.",
  saved_discover: "Explorar la agenda",
  context_tonight: "Esta noche",
  context_weekend: "Este finde",
  context_surprise_submit: "Sorprendeme ahora",
  context_input_examples: "música en vivo, noche romántica, eventos gratis...",
  context_prompt_time_tonight: "esta noche",
  context_prompt_time_weekend: "este finde",
  context_prompt_time_only: "Elegí algo para mí {time}",
  concierge_event_details: "Detalles del evento",
  event_back_to_chat: "Volver al chat",
  event_ended: "Este evento ya terminó.",
  event_barrio_agenda: "Ver qué hay en {barrio}",
  event_weekly_agenda: "Ver la agenda de esta semana",
  event_view_all_barrio: "Ver todo en {barrio}",
  event_view_more_events: "Ver más eventos",
  event_save: "Guardar",
  event_saved: "Guardado",
  event_remove_from_saved: "Quitar de guardados",
  event_sign_in_to_save: "Iniciá sesión para guardar eventos",
  event_save_error: "No pudimos guardar el cambio. Probá de nuevo.",
  event_loading_saved: "Cargando estado guardado",
  event_share: "Compartir",
  event_share_text_venue: "Mirá {name} en {venue}",
  event_share_text_no_venue: "Mirá {name}",
  event_copied: "Copiado",
  event_maps: "Mapa",
  event_open_maps: "Abrir en Maps",
  event_venue_label: "Lugar",
  event_price_label: "Entrada",
  event_via_source: "vía {source}",
  event_limited_info: "Información limitada",
  event_doors: "Puerta {time}",
  event_organized_by: "Organiza {name}",
  event_with_performers: "Con {names}",
  event_location_hidden: "La ubicación se comparte después de registrarte",
  event_get_tickets_on: "Conseguir entradas en {source}",
  event_get_tickets: "Conseguir entradas",
  event_rsvp_on: "Confirmar asistencia en {source}",
  event_rsvp: "Confirmar asistencia",
  event_register_on: "Registrarse en {source}",
  event_register: "Registrarse",
  event_view_on: "Ver en {source}",
  event_tickets_and_info_on: "Entradas e info en {source}",
  event_tickets_and_info: "Entradas e info",
  event_ask_ai_chat: "Preguntar al chat IA",
  event_ask_ai_chat_for: "Preguntar al chat IA sobre {name}",
  event_enlarge_flyer: "Ampliar el flyer de {name}",
  event_flyer_dialog_title: "Flyer de {name}",
  event_flyer_zoom_in: "Acercar",
  event_flyer_zoom_out: "Alejar",
  event_more_kind_music: "Más música en vivo",
  event_more_kind_theater: "Más teatro",
  event_more_kind_exhibition: "Más muestras",
  event_more_kind_fair: "Más ferias",
  event_more_kind_literature: "Más poesía",
  event_more_kind_film: "Más cine",
  event_more_kind_dance: "Más tango",
  event_keep_exploring: "Seguir explorando",
  agenda_topics_nav_label: "Categorías",
  event_open_event: "Abrir evento",
  event_free: "Gratis",
  event_price_tba: "Precio a confirmar",
  event_price_advance: "Anticipada {amount}",
  event_details_short: "Detalles",
  event_report_trigger: "Reportar un cambio o cancelación",
  event_report_title: "¿Qué cambió en este evento?",
  event_report_canceled: "Cancelado o reprogramado",
  event_report_wrong_time: "Fecha u horario incorrecto",
  event_report_wrong_venue: "Lugar o dirección incorrecta",
  event_report_sold_out: "Entradas agotadas",
  event_report_other: "Otro motivo",
  event_report_note_label: "Detalles (opcional)",
  event_report_note_placeholder:
    "Ej: pasó al sábado a las 21:00 o la sala avisó que se suspendió…",
  event_report_submit: "Enviar reporte",
  event_report_sending: "Enviando...",
  event_report_thanks: "Gracias, vamos a revisar este evento.",
  event_report_error:
    "No pudimos enviar tu reporte ahora. Probá de nuevo en un momento.",
  event_report_cancel: "Cerrar",
  concierge_location_tba: "Lugar a confirmar",
  concierge_time_tba: "Horario a confirmar",
  profile_back: "Volver a la agenda",
  mcp_beta_label: "Beta pública",
  mcp_title: "Eventos de Buenos Aires en tu asistente de IA",
  mcp_intro:
    "Conectá BA Eventos a tu asistente de IA para buscar eventos actuales en Buenos Aires sin salir del chat.",
  mcp_endpoint_label: "Endpoint de MCP",
  mcp_copy_endpoint: "Copiar endpoint",
  mcp_endpoint_copied: "Endpoint copiado",
  mcp_endpoint_copy_failed:
    "No se pudo copiar. Seleccioná y copiá el endpoint manualmente.",
  mcp_claude_title: "Conectalo en Claude",
  mcp_claude_step_open:
    "En Claude, en la web o en escritorio, abrí Customize → Connectors.",
  mcp_claude_step_add:
    "Elegí + Add → Add custom connector y llamalo BA Eventos.",
  mcp_claude_step_url:
    "Pegá {endpoint} como endpoint y avanzá después de revisar la autenticación detectada.",
  mcp_claude_step_auth: "Elegí No sign in en Authentication y terminá con Add.",
  mcp_claude_step_enable:
    "En un chat, abrí + → Connectors y activá BA Eventos.",
  mcp_claude_workspace_note:
    "En un espacio Team o Enterprise, un propietario puede tener que agregarlo primero.",
  mcp_claude_guide: "Guía oficial de configuración de Claude",
  mcp_connect_title: "Conectalo en ChatGPT",
  mcp_chatgpt_step_open: "Abrí ChatGPT en la web y entrá a Plugins.",
  mcp_chatgpt_step_add:
    "Elegí + → Add custom MCP server. Llamalo BA Eventos y pegá {endpoint} en Server URL.",
  mcp_chatgpt_step_auth:
    "Elegí No authentication, revisá el aviso y seleccioná Create as a plugin.",
  mcp_chatgpt_step_install:
    "Buscá BA Eventos en tus plugins personales e instalalo.",
  mcp_chatgpt_step_enable:
    "Empezá un nuevo chat en Work, escribí @ y elegí BA Eventos. Después, preguntá por eventos.",
  mcp_chatgpt_workspace_note:
    "Tu espacio de trabajo debe permitir servidores MCP personalizados.",
  mcp_chatgpt_guide: "Guía oficial de configuración de ChatGPT",
  mcp_tools_title: "Herramientas disponibles",
  mcp_search_events:
    "Busca en el catálogo de eventos con filtros como fecha, barrio, categoría y presupuesto.",
  mcp_get_event: "Trae los detalles y links de origen de un evento.",
  mcp_example_title: "Probá pedir",
  mcp_example: "Buscá música en vivo gratis en Palermo este viernes",
  mcp_limits_title: "Alcance y límites",
  mcp_limits:
    "Solo lectura. No necesitás una cuenta de BA Eventos. Las búsquedas devuelven hasta 5 resultados. Límite: 10 llamadas a herramientas por minuto por IP.",
  mcp_back: "Volver a la agenda",
  mcp_privacy: "Privacidad",
  mcp_signpost: "¿Usás un asistente de IA? Conectá BA Eventos",
  chat_history_loading: "Cargando conversaciones...",
  chat_history_error: "No se pudieron cargar las conversaciones",
  saved_load_error: "No se pudieron cargar los eventos guardados",
  home_filter_neighborhoods: "Por barrio →",
  home_prompt_chip_1_label: "Teatro en Almagro hoy",
  home_prompt_chip_1_query: "¿Qué teatro hay en Almagro hoy?",
  home_prompt_chip_2_label: "Música en vivo en Palermo",
  home_prompt_chip_2_query: "¿Dónde hay música en vivo en Palermo?",
  home_prompt_chip_3_label: "A la gorra este finde",
  home_prompt_chip_3_query: "¿Qué hay a la gorra este finde?",
  event_all_day: "Todo el día",
  event_loading: "Cargando evento...",
  event_not_found: "No encontramos este evento",
  event_not_found_body:
    "Puede que la sala lo haya bajado o que el enlace esté incompleto. Mirá qué hay hoy o preguntale al chat.",
  agenda_not_found_venue: "No encontramos esa sala",
  agenda_not_found_page: "No encontramos esa agenda",
  page_unavailable:
    "No pudimos cargar esta página por un problema de nuestro lado. Probá recargar en un momento.",
  event_image_alt: "Imagen de {name}",
  event_related_barrio: "Próximos eventos en {barrio}",
  event_related_nearby: "Cerca de {barrio} esta semana",
  event_related_city: "Esta semana en Buenos Aires",
  event_venue_instagram_aria: "Instagram de {venue}: @{handle}",
  event_venue_fallback: "el lugar",
  event_bg_preview_unavailable: "Adelanto no disponible",
  event_bg_preview_pause: "Pausar adelanto",
  event_bg_preview_listen: "Escuchar adelanto",
  event_bg_preview_progress: "Progreso del adelanto",
  event_bg_new_tab_hint: " (se abre en una pestaña nueva)",
  event_bg_details_label: "Detalles",
  event_bg_watch_trailer: "Ver tráiler en YouTube",
  event_bg_sources_label: "Fuentes:",
  home_seo_title: "Qué hacer hoy en Buenos Aires | BA Eventos",
  home_seo_description:
    "Qué hacer hoy y esta semana en Buenos Aires: teatro independiente, música en vivo, cine, muestras y planes gratis de más de 800 salas.",
  home_built_by_prefix: "Hecho por ",
  not_found_head_title: "Página no encontrada | BA Eventos",
  not_found_heading: "No encontramos esa página",
  not_found_body:
    "Puede que el enlace haya cambiado o que la fecha ya haya pasado. Elegí por dónde seguir:",
  auth_callback_head_title: "No pudimos iniciar sesión | BA Eventos",
  auth_callback_heading: "No pudimos iniciar sesión",
  auth_callback_default_error:
    "Este enlace de acceso ya no es válido. Pedí uno nuevo.",
  auth_callback_unknown_error:
    "No pudimos completar el inicio de sesión. Volvé a intentarlo.",
  auth_callback_return: "Volver a iniciar sesión",
  pwa_offline_status: "Sin conexión. Mostrando contenido guardado.",
  pwa_update_available: "Nueva versión disponible · Actualizar",
  app_load_view_error: "No pudimos cargar esta página. Probá recargar.",
  app_reload: "Recargar",
} as const;

export type MessageKey = keyof typeof UI_MESSAGES_ES;

export interface SurfaceCopy {
  readonly email: {
    readonly magicLink: {
      readonly subject: string;
      readonly title: string;
      readonly body: (minutes: number) => string;
      readonly button: string;
      readonly ignore: string;
      readonly footer: string;
    };
  };
  readonly telegram: {
    readonly saveUnavailable: string;
    readonly unsaveUnavailable: string;
    readonly loginUnavailable: string;
    readonly shareGuidance: string;
    readonly timeTba: string;
    readonly locationTba: string;
    readonly directions: string;
    readonly venue: string;
    readonly instagram: string;
    readonly eventsLead: (count: number) => string;
    readonly pickLead: string;
    readonly commands: {
      readonly start: string;
      readonly promptQueries: {
        readonly chill: string;
        readonly weekend: string;
        readonly free: string;
        readonly live: string;
      };
      readonly help: string;
      readonly fresh: string;
      readonly privacy: string;
      readonly privacyButton: string;
      readonly legacyAccepted: string;
      readonly declined: string;
      readonly deleted: string;
      readonly rateLimited: string;
      readonly unsupported: string;
      readonly draft: string;
      readonly found: string;
    };
    readonly recommendationFallback: {
      readonly singleAck: string;
      readonly singleNextStep: string;
      readonly pluralAck: (count: number) => string;
      readonly pluralNextStep: string;
    };
  };
  readonly eventBackground: {
    readonly eyebrows: {
      readonly film: string;
      readonly theater: string;
      readonly music: string;
      readonly exhibition: string;
      readonly literature: string;
      readonly other: string;
    };
  };
  readonly discovery: {
    readonly cta: {
      readonly defaultHeading: string;
      readonly defaultSubtitle: string;
      readonly chat: string;
      readonly instagram: string;
      readonly telegram: string;
      readonly external: string;
    };
    readonly venueProfile: {
      readonly heading: string;
      readonly featuresAria: string;
      readonly sourcesLabel: string;
      readonly spaceTypes: {
        readonly independent_theater: string;
        readonly music_venue: string;
        readonly jazz_club: string;
        readonly cultural_center: string;
        readonly cinema: string;
        readonly gallery: string;
        readonly museum: string;
        readonly bookstore: string;
        readonly bar_cultural: string;
        readonly community_space: string;
        readonly other: string;
      };
      readonly seating: {
        readonly seated: string;
        readonly standing: string;
        readonly mixed: string;
      };
      readonly barAndFood: string;
      readonly indoorAndOutdoor: string;
      readonly vibeTags: {
        readonly intimate: string;
        readonly warm: string;
        readonly cozy: string;
        readonly relaxed: string;
        readonly festive: string;
        readonly vibrant: string;
        readonly upbeat: string;
        readonly intense: string;
        readonly danceable: string;
        readonly nightlife: string;
        readonly acoustic: string;
        readonly reflective: string;
        readonly emotional: string;
        readonly nostalgic: string;
        readonly poetic: string;
        readonly playful: string;
        readonly humorous: string;
        readonly absurdist: string;
        readonly dark: string;
        readonly dreamy: string;
        readonly romantic: string;
        readonly political: string;
        readonly satirical: string;
        readonly sensory: string;
        readonly experimental: string;
        readonly avant_garde: string;
        readonly alternative: string;
        readonly independent: string;
        readonly emerging: string;
        readonly classic: string;
        readonly traditional: string;
        readonly historical: string;
        readonly iconic: string;
        readonly bohemian: string;
        readonly neighborhood: string;
        readonly family_friendly: string;
        readonly community: string;
        readonly participatory: string;
        readonly academic: string;
        readonly outdoor: string;
      };
    };
    readonly agenda: {
      readonly loading: string;
      readonly readGuideLink: string;
    };
    readonly about: {
      readonly loading: string;
    };
    readonly navigation: {
      readonly dateNavLabel: string;
      readonly dates: {
        readonly today: string;
        readonly weekend: string;
        readonly week: string;
        readonly free: string;
        readonly neighborhoods: string;
      };
      readonly venuesShort: string;
      readonly topics: {
        readonly theater: string;
        readonly liveMusic: string;
        readonly markets: string;
        readonly exhibitions: string;
        readonly poetry: string;
        readonly tango: string;
        readonly jazz: string;
        readonly film: string;
      };
      readonly footer: {
        readonly agendaHeading: string;
        readonly venuesAndSpaces: string;
        readonly guidesHeading: string;
        readonly guideTheater: string;
        readonly guideLiveMusic: string;
        readonly guideFreeCulture: string;
        readonly brandHeading: string;
        readonly about: string;
        readonly mcp: string;
        readonly privacy: string;
        readonly marketsAndFairs: string;
        readonly independentTheater: string;
        readonly dateLinks: {
          readonly today: string;
          readonly weekend: string;
          readonly week: string;
          readonly free: string;
          readonly neighborhoods: string;
        };
      };
      readonly alternateLabel: string;
    };
    readonly homeVenueCount: {
      readonly fallback: string;
      readonly over: (rounded: number) => string;
      readonly exact: (n: number) => string;
    };
    readonly barrioIndexPage: {
      readonly title: string;
      readonly heading: string;
      readonly description: string;
      readonly updated: (formattedDate: string) => string;
      readonly introWeekly: (
        weeklyEventTotal: number,
        activeWeeklyCount: number,
        laterOnlyCount: number
      ) => string;
      readonly introUpcoming: (activeUpcomingCount: number) => string;
      readonly introEmpty: string;
    };
    readonly venueIndexPage: {
      readonly title: string;
      readonly heading: string;
      readonly description: string;
      readonly updated: (formattedDate: string) => string;
      readonly introActive: (
        formattedDate: string,
        venueTotal: number,
        eventTotal: number,
        barrioTotal: number
      ) => string;
      readonly introEmpty: string;
    };
    readonly guide: {
      readonly breadcrumbAria: string;
      readonly browseActiveVenues: string;
      readonly upcomingScheduleLink: string;
      readonly sourcesHeading: string;
      readonly moreGuidesHeading: string;
      readonly readGuideLink: string;
    };
    readonly venueIndex: {
      readonly loading: string;
      readonly loadError: string;
      readonly searchLabel: string;
      readonly searchPlaceholder: string;
      readonly clearSearch: string;
      readonly sortLabel: string;
      readonly sortEvents: string;
      readonly sortAlpha: string;
      readonly noMatches: string;
      readonly resetFilter: string;
      readonly eventCount: (n: number) => string;
      readonly todayBadge: (n: number) => string;
      readonly ctaHeading: string;
      readonly ctaSubtitle: string;
      readonly browseBarrios: string;
    };
    readonly barrioIndex: {
      readonly loading: string;
      readonly loadError: string;
      readonly featuredHeading: string;
      readonly searchLabel: string;
      readonly searchPlaceholder: string;
      readonly clearSearch: string;
      readonly sortLabel: string;
      readonly sortAlpha: string;
      readonly sortEvents: string;
      readonly weeklyHeading: string;
      readonly laterHeading: string;
      readonly quietToggle: (n: number) => string;
      readonly quietFilteredHeading: string;
      readonly quietBadge: string;
      readonly noMatches: string;
      readonly resetFilter: string;
      readonly ctaHeading: string;
      readonly ctaSubtitle: string;
      readonly eventCount: (n: number) => string;
      readonly todayBadge: (n: number) => string;
      readonly venueCount: (n: number) => string;
      readonly upcomingCount: (n: number) => string;
      readonly nextDate: (date: string) => string;
    };
    readonly barrioMiniMap: {
      readonly title: string;
      readonly ariaLabel: string;
      readonly prompt: string;
      readonly legendQuiet: string;
      readonly legendLater: string;
      readonly legendActive: string;
      readonly openLabel: string;
      readonly weeklyCount: (n: number) => string;
      readonly todaySuffix: (n: number) => string;
      readonly upcomingCount: (n: number) => string;
      readonly nextDateSuffix: (date: string) => string;
      readonly noEvents: string;
    };
  };
  readonly profile: {
    readonly heading: string;
    readonly subtitle: string;
    readonly signedOutSubtitle: string;
    readonly account: string;
    readonly email: string;
    readonly displayName: string;
    readonly displayNameHelper: string;
    readonly displayNameInvalid: string;
    readonly displayNameUpdated: string;
    readonly displayNameSaveError: string;
    readonly save: string;
    readonly language: string;
    readonly dangerZone: string;
    readonly dangerDesc: string;
    readonly deleteButton: string;
    readonly deleteDialogTitle: string;
    readonly deleteDialogDesc: string;
    readonly deleteConfirmWord: string;
    readonly deleteTypePrefix: string;
    readonly deleteTypeSuffix: string;
    readonly deleteKeepAccount: string;
    readonly deleteConfirmButton: string;
    readonly deleteError: string;
    readonly signOutCleanupError: string;
    readonly cancel: string;
    readonly finishSignOut: string;
  };
  readonly privacy: {
    readonly title: string;
    readonly updated: string;
    readonly intro: string;
    readonly sections: ReadonlyArray<{
      readonly title: string;
      readonly body: ReadonlyArray<string>;
    }>;
  };
  readonly newsletter: {
    readonly signup: {
      readonly heading: string;
      readonly subtitle: string;
      readonly emailLabel: string;
      readonly emailPlaceholder: string;
      readonly submitButton: string;
      readonly submittingButton: string;
      readonly reassurance: string;
      readonly sampleToggleOpen: string;
      readonly sampleToggleClose: string;
      readonly sampleEyebrow: string;
      readonly sampleSubject: string;
      readonly sampleFooterNote: string;
      readonly successTitle: string;
      readonly successBody: (email: string) => string;
      readonly invalidEmail: string;
      readonly rateLimited: string;
      readonly genericError: string;
    };
    readonly confirm: {
      readonly pageTitle: string;
      readonly readyTitle: string;
      readonly readyBody: string;
      readonly confirmButton: string;
      readonly loadingTitle: string;
      readonly loadingBody: string;
      readonly confirmedTitle: string;
      readonly confirmedBody: string;
      readonly invalidTitle: string;
      readonly invalidBody: string;
      readonly errorTitle: string;
      readonly errorBody: string;
      readonly retryButton: string;
      readonly backToAgenda: string;
      readonly prefsHeading: string;
      readonly prefsBody: string;
      readonly barriosLabel: string;
      readonly kindsLabel: string;
      readonly freeLabel: string;
      readonly savePrefsButton: string;
      readonly savingPrefsButton: string;
      readonly savedPrefsNotice: string;
      readonly prefsError: string;
    };
    readonly confirmEmail: {
      readonly subject: string;
      readonly preheader: string;
      readonly heading: string;
      readonly body: string;
      readonly button: string;
      readonly expiry: string;
      readonly footer: string;
    };
    readonly digestEmail: {
      readonly subjectPrefix: string;
      readonly preheader: string;
      readonly eyebrow: string;
      readonly intro: string;
      readonly ctaAgenda: string;
      readonly viewEvent: string;
      readonly freeLabel: string;
      readonly payWhatYouCanLabel: string;
      readonly doorsLabel: string;
      readonly timeTbaLabel: string;
      readonly unsubscribeLabel: string;
      readonly legalNotice: string;
    };
  };
  readonly chatSuggestions: {
    readonly alternativesPrompt: string;
    readonly showAlternativesLabel: string;
    readonly moreChillLabel: string;
    readonly moreChillPrompt: string;
    readonly moreEnergyLabel: string;
    readonly moreEnergyPrompt: string;
    readonly differentAreaLabel: string;
    readonly differentAreaPrompt: (neighborhood: string) => string;
    readonly moreBudgetLabel: string;
    readonly moreBudgetPrompt: string;
    readonly paidOptionsLabel: string;
    readonly paidOptionsPrompt: string;
    readonly tonightLabel: string;
    readonly tonightPrompt: string;
    readonly weekendLabel: string;
    readonly weekendPrompt: string;
    readonly freeOnlyLabel: string;
    readonly freeOnlyPrompt: string;
    readonly inNeighborhoodLabel: (neighborhood: string) => string;
    readonly inNeighborhoodPrompt: (neighborhood: string) => string;
    readonly anyNeighborhoodLabel: string;
    readonly anyNeighborhoodPrompt: string;
    readonly expandWeekLabel: string;
    readonly expandWeekPrompt: string;
    readonly includePaidLabel: string;
    readonly includePaidPrompt: string;
    readonly fallbackTonightLabel: string;
    readonly fallbackTonightPrompt: string;
    readonly fallbackWeekLabel: string;
    readonly fallbackWeekPrompt: string;
    readonly fallbackMusicLabel: string;
    readonly fallbackMusicPrompt: string;
    readonly fallbackTheaterLabel: string;
    readonly fallbackTheaterPrompt: string;
  };
  readonly chatAgent: {
    readonly clarifications: {
      readonly which_event: string;
      readonly which_day: string;
      readonly which_time: string;
      readonly which_neighborhood: string;
      readonly which_category: string;
      readonly which_venue: string;
      readonly budget: string;
    };
    readonly fallbackError: string;
    readonly noOtherOptions: string;
    readonly directionsFollowUp: string;
    readonly startTimeUnconfirmed: string;
    readonly searchStatus: {
      readonly defaultNoun: string;
      readonly categories: Readonly<Record<string, string>>;
      readonly times: Readonly<Record<string, string>>;
      readonly freeSubject: (noun: string) => string;
      readonly atVenue: (venue: string) => string;
      readonly inNearbyBarrios: (barrios: string) => string;
      readonly inBarrios: (barrios: string) => string;
      readonly searching: (parts: string) => string;
    };
  };
}

const countWord = (n: number, singular: string, plural = `${singular}s`) =>
  `${n} ${n === 1 ? singular : plural}`;

export const SURFACE_COPY_ES: SurfaceCopy = {
  email: {
    magicLink: {
      subject: "Tu enlace para entrar a BA Eventos",
      title: "Iniciá sesión en tu cuenta",
      body: (minutes: number) =>
        `Tocá el botón para iniciar sesión en BA Eventos. El enlace vence en ${minutes} minutos y sirve una sola vez.`,
      button: "Iniciar sesión en BA Eventos",
      ignore: "Si no pediste este correo, podés ignorarlo.",
      footer: "BA Eventos · Cultura independiente en Buenos Aires",
    },
  },
  telegram: {
    saveUnavailable: "Todavía no se pueden guardar eventos desde Telegram.",
    unsaveUnavailable:
      "Los controles de guardados todavía no están disponibles en Telegram.",
    loginUnavailable:
      "En este piloto, los guardados no están vinculados con Telegram.",
    shareGuidance:
      "Abrí el enlace del evento y usá la opción de compartir de tu dispositivo para enviárselo a un amigo.",
    timeTba: "Horario a confirmar",
    locationTba: "Ubicación a confirmar",
    directions: "Cómo llegar",
    venue: "Lugar",
    instagram: "Instagram",
    eventsLead: (count: number) => `Acá tenés ${count} eventos:`,
    pickLead: "Mi recomendación principal:",
    commands: {
      start:
        "¡Hola! Preguntame qué hay para hacer en Buenos Aires por barrio, día o presupuesto. Uso IA para buscar en la agenda y los chats pueden guardarse hasta 30 días (usá /delete cuando quieras). Al seguir, aceptás la política de privacidad.",
      promptQueries: {
        chill: "¿Algo tranqui para hoy?",
        weekend: "¿Qué hay este finde?",
        free: "Eventos gratis cerca",
        live: "Música en vivo hoy",
      },
      help: "Preguntame por eventos, fechas, barrios, lugares o cómo llegar. Comandos: /new, /privacy, /delete. Telegram no permite guardar eventos ni vincular cuentas.",
      fresh: "Empezamos una conversación nueva.",
      privacy:
        "Detalles de privacidad de Telegram. Los chats pueden guardarse hasta 30 días. Usá /delete en cualquier momento para borrar los datos de tu conversación.",
      privacyButton: "Privacidad",
      legacyAccepted:
        "Gracias. Podés mandarme una pregunta sobre eventos cuando quieras.",
      declined:
        "Rechazado. Eliminamos los datos de tu conversación de Telegram.",
      deleted: "Eliminamos los datos de tu conversación de Telegram.",
      rateLimited:
        "Mandaste muchos mensajes seguidos. Probá de nuevo en un rato. /help, /privacy y /delete siguen disponibles.",
      unsupported: "No reconocí ese comando. Probá /help.",
      draft: "Buscando eventos…",
      found: "Encontré eventos…",
    },
    recommendationFallback: {
      singleAck: "Encontré una opción que puede ir bien para este plan.",
      singleNextStep: "¿Querés que te cuente más o te ayudo con indicaciones?",
      pluralAck: (count: number) =>
        `Encontré ${count} opciones que pueden ir bien para este plan.`,
      pluralNextStep:
        "¿Querés que te cuente más de alguna o te ayudo a elegir?",
    },
  },
  eventBackground: {
    eyebrows: {
      film: "Sobre la película",
      theater: "Sobre la obra",
      music: "Sobre el artista",
      exhibition: "Sobre la muestra",
      literature: "Sobre el libro",
      other: "Sobre el evento",
    },
  },
  discovery: {
    cta: {
      defaultHeading: "¿Buscás otro barrio, día o plan?",
      defaultSubtitle:
        "Preguntale al chat o seguí la selección diaria y del finde.",
      chat: "Preguntar en el chat",
      instagram: "Selección diaria en Instagram",
      telegram: "Preguntar en Telegram",
      external: "(se abre en una pestaña nueva)",
    },
    venueProfile: {
      heading: "Sobre el lugar",
      featuresAria: "Características",
      sourcesLabel: "Fuentes:",
      spaceTypes: {
        independent_theater: "Teatro independiente",
        music_venue: "Club de música",
        jazz_club: "Club de jazz",
        cultural_center: "Centro cultural",
        cinema: "Cine",
        gallery: "Galería de arte",
        museum: "Museo",
        bookstore: "Librería",
        bar_cultural: "Bar cultural",
        community_space: "Espacio comunitario",
        other: "Espacio cultural",
      },
      seating: {
        seated: "Con butacas",
        standing: "De pie",
        mixed: "Sentado y de pie",
      },
      barAndFood: "Bar y comida",
      indoorAndOutdoor: "Interior y aire libre",
      vibeTags: {
        intimate: "Íntimo",
        warm: "Cálido",
        cozy: "Acogedor",
        relaxed: "Relajado",
        festive: "Festivo",
        vibrant: "Vibrante",
        upbeat: "Energético",
        intense: "Intenso",
        danceable: "Bailable",
        nightlife: "Nocturno",
        acoustic: "Acústico",
        reflective: "Reflexivo",
        emotional: "Emotivo",
        nostalgic: "Nostálgico",
        poetic: "Poético",
        playful: "Lúdico",
        humorous: "Humorístico",
        absurdist: "Absurdo",
        dark: "Oscuro",
        dreamy: "Onírico",
        romantic: "Romántico",
        political: "Político",
        satirical: "Satírico",
        sensory: "Sensorial",
        experimental: "Experimental",
        avant_garde: "Vanguardia",
        alternative: "Alternativo",
        independent: "Independiente",
        emerging: "Emergente",
        classic: "Clásico",
        traditional: "Tradicional",
        historical: "Histórico",
        iconic: "Emblemático",
        bohemian: "Bohemio",
        neighborhood: "Barrial",
        family_friendly: "Familiar",
        community: "Comunitario",
        participatory: "Participativo",
        academic: "Académico",
        outdoor: "Al aire libre",
      },
    },
    agenda: {
      loading: "Cargando agenda...",
      readGuideLink: "Leer la guía →",
    },
    about: {
      loading: "Cargando información sobre BA Eventos…",
    },
    navigation: {
      dateNavLabel: "Agenda",
      dates: {
        today: "Hoy",
        weekend: "Este finde",
        week: "Esta semana",
        free: "Gratis",
        neighborhoods: "Por barrio",
      },
      venuesShort: "Salas",
      topics: {
        theater: "Teatro",
        liveMusic: "Música en vivo",
        markets: "Ferias",
        exhibitions: "Muestras",
        poetry: "Poesía",
        tango: "Tango",
        jazz: "Jazz",
        film: "Cine",
      },
      footer: {
        agendaHeading: "Agenda",
        venuesAndSpaces: "Salas y espacios",
        guidesHeading: "Guías",
        guideTheater: "Guía de teatro independiente",
        guideLiveMusic: "Guía de salas de música en vivo",
        guideFreeCulture: "Guía de cultura gratis",
        brandHeading: "BA Eventos",
        about: "Qué es BA Eventos",
        mcp: "Conectá tu asistente de IA",
        privacy: "Privacidad",
        marketsAndFairs: "Ferias",
        independentTheater: "Teatro independiente",
        dateLinks: {
          today: "Hoy",
          weekend: "Este finde",
          week: "Esta semana",
          free: "Gratis",
          neighborhoods: "Por barrio",
        },
      },
      alternateLabel: "En castellano",
    },
    homeVenueCount: {
      fallback: "más de 150 salas",
      over: (rounded: number) => `más de ${rounded} salas`,
      exact: (n: number) => `${n} ${n === 1 ? "sala" : "salas"}`,
    },
    barrioIndexPage: {
      title: "Agenda por barrio en Buenos Aires | BA Eventos",
      heading: "Agenda por barrio en Buenos Aires",
      description:
        "Encontrá próximos eventos culturales en los 48 barrios de Buenos Aires, ordenados alfabéticamente y con mapa interactivo.",
      updated: (formattedDate: string) => `Actualizado el ${formattedDate}`,
      introWeekly: (
        weeklyEventTotal: number,
        activeWeeklyCount: number,
        laterOnlyCount: number
      ) =>
        `${countWord(weeklyEventTotal, "evento")} en ${countWord(activeWeeklyCount, "barrio")} esta semana${laterOnlyCount > 0 ? `, y ${countWord(laterOnlyCount, "barrio más", "barrios más")} con próximas fechas` : ""}.`,
      introUpcoming: (activeUpcomingCount: number) =>
        `${countWord(activeUpcomingCount, "barrio")} con próximos eventos culturales en Buenos Aires.`,
      introEmpty:
        "Explorá los 48 barrios de Buenos Aires o mirá la agenda de esta semana.",
    },
    venueIndexPage: {
      title: "Salas y centros culturales de Buenos Aires | BA Eventos",
      heading: "Salas y centros culturales de Buenos Aires",
      description:
        "Explorá salas de teatro independiente, clubes de música, galerías y centros culturales de Buenos Aires con agenda actualizada.",
      updated: (formattedDate: string) => `Actualizado el ${formattedDate}`,
      introActive: (
        formattedDate: string,
        venueTotal: number,
        eventTotal: number,
        barrioTotal: number
      ) =>
        `Hoy, ${formattedDate}, BA Eventos reúne ${countWord(venueTotal, "sala y espacio activo", "salas y espacios activos")} con ${countWord(eventTotal, "evento próximo", "eventos próximos")} en ${countWord(barrioTotal, "barrio")} de Buenos Aires.`,
      introEmpty:
        "Explorá salas de teatro independiente, clubes de música, galerías y centros culturales de Buenos Aires en BA Eventos.",
    },
    guide: {
      breadcrumbAria: "Ruta de navegación",
      browseActiveVenues: "Explorar todas las salas",
      upcomingScheduleLink: "Ver próximas fechas →",
      sourcesHeading: "Fuentes oficiales y de referencia",
      moreGuidesHeading: "Más guías culturales de Buenos Aires",
      readGuideLink: "Leer guía →",
    },
    venueIndex: {
      loading: "Cargando salas...",
      loadError: "No pudimos cargar las salas.",
      searchLabel: "Buscar sala o barrio",
      searchPlaceholder: "Ej: Konex, Café Vinilo, Almagro…",
      clearSearch: "Limpiar búsqueda",
      sortLabel: "Orden",
      sortEvents: "Más eventos",
      sortAlpha: "A–Z",
      noMatches: "No encontramos una sala con ese nombre o barrio.",
      resetFilter: "Ver todas las salas",
      eventCount: (n: number) =>
        `${n} ${n === 1 ? "evento próximo" : "eventos próximos"}`,
      todayBadge: (n: number) => `${n} hoy`,
      ctaHeading: "¿Buscás una sala puntual o un plan para hoy?",
      ctaSubtitle:
        "Preguntale al chat por zona o explorá la agenda por barrio.",
      browseBarrios: "Ver los 48 barrios de Buenos Aires",
    },
    barrioIndex: {
      loading: "Cargando barrios...",
      loadError: "No pudimos cargar los barrios.",
      featuredHeading: "Más actividad esta semana",
      searchLabel: "Buscar barrio",
      searchPlaceholder: "Ej: Almagro, Palermo, San Telmo…",
      clearSearch: "Limpiar búsqueda",
      sortLabel: "Orden",
      sortAlpha: "A–Z",
      sortEvents: "Más eventos",
      weeklyHeading: "Esta semana por barrio",
      laterHeading: "Próximamente",
      quietToggle: (n: number) =>
        `Ver los otros ${n} barrios de CABA (con sugerencias cercanas)`,
      quietFilteredHeading: "Sin eventos esta semana · ver cercanos",
      quietBadge: "Ver cercanos",
      noMatches: "No encontramos un barrio con ese nombre.",
      resetFilter: "Ver los 48 barrios",
      ctaHeading: "¿Buscás otro barrio, día o plan?",
      ctaSubtitle:
        "Preguntale al chat por zona o seguí la selección diaria y del finde.",
      eventCount: (n: number) => `${n} ${n === 1 ? "evento" : "eventos"}`,
      todayBadge: (n: number) => `${n} hoy`,
      venueCount: (n: number) => `${n} ${n === 1 ? "lugar" : "lugares"}`,
      upcomingCount: (n: number) => `${n} ${n === 1 ? "próximo" : "próximos"}`,
      nextDate: (date: string) => `Próximo: ${date}`,
    },
    barrioMiniMap: {
      title: "Mapa de CABA",
      ariaLabel: "Mapa interactivo de los barrios de Buenos Aires",
      prompt: "Pasá el cursor o tocá un barrio en el mapa",
      legendQuiet: "Sin fechas",
      legendLater: "Próximo",
      legendActive: "Más esta semana",
      openLabel: "Ver",
      weeklyCount: (n: number) =>
        `${n} ${n === 1 ? "evento" : "eventos"} esta semana`,
      todaySuffix: (n: number) => ` · ${n} hoy`,
      upcomingCount: (n: number) => `${n} ${n === 1 ? "próximo" : "próximos"}`,
      nextDateSuffix: (date: string) => ` · próximo ${date}`,
      noEvents: "Sin eventos esta semana · ver cercanos",
    },
  },
  profile: {
    heading: "Perfil",
    subtitle: "Administrá tu perfil y tus preferencias de cuenta",
    signedOutSubtitle: "Iniciá sesión para editar tu perfil y preferencias.",
    account: "Cuenta",
    email: "Email",
    displayName: "Nombre para mostrar",
    displayNameHelper: "Hasta 80 caracteres.",
    displayNameInvalid: "Escribí un nombre de hasta 80 caracteres.",
    displayNameUpdated: "Nombre guardado.",
    displayNameSaveError:
      "No pudimos guardar tu nombre ahora. Probá de nuevo en un momento.",
    save: "Guardar",
    language: "Idioma",
    dangerZone: "Eliminar cuenta",
    dangerDesc:
      "Borrá tu cuenta, tus eventos guardados y tu historial de chats de forma permanente. Esto no se puede deshacer.",
    deleteButton: "Eliminar cuenta",
    deleteDialogTitle: "¿Eliminar tu cuenta para siempre?",
    deleteDialogDesc:
      "Se van a borrar tu perfil, tus eventos guardados y tus conversaciones de chat. Esta acción no se puede deshacer.",
    deleteConfirmWord: "ELIMINAR",
    deleteTypePrefix: "Escribí",
    deleteTypeSuffix: "para confirmar",
    deleteKeepAccount: "No, mantener mi cuenta",
    deleteConfirmButton: "Sí, eliminar mi cuenta",
    deleteError:
      "No pudimos eliminar tu cuenta ahora. Probá de nuevo o escribinos desde Comentarios.",
    signOutCleanupError:
      "Eliminamos tu cuenta, pero tu sesión quedó abierta en este navegador. Tocá el botón para cerrarla.",
    cancel: "Cancelar",
    finishSignOut: "Terminar cierre de sesión",
  },
  privacy: {
    title: "Política de Privacidad",
    updated: "Última actualización: diciembre de 2026",
    intro:
      "BA Eventos ayuda a descubrir eventos en Buenos Aires desde la web y nuestro bot de Telegram. Esto es lo que guardamos y para qué se usa.",
    sections: [
      {
        title: "Cuenta y eventos guardados",
        body: [
          "Si iniciás sesión, guardamos tu email, tu nombre visible, tu preferencia de idioma y los eventos que guardás. Podés entrar con un enlace por email o con Google.",
        ],
      },
      {
        title: "Newsletter semanal",
        body: [
          "Si te suscribís al correo semanal «Este finde en Buenos Aires», guardamos tu email, tu idioma, la página desde donde te anotaste, tus marcas de consentimiento y las preferencias opcionales de barrios o tipos de eventos que elijas.",
          "Usamos Cloudflare Email Sending para el enlace de confirmación y Resend para enviar el boletín semanal desde agenda.baeventos.com. Podés darte de baja en un clic desde cualquier correo (Decreto 1558/2001, art. 27) o pedir la eliminación de tus datos escribiendo a hola@baeventos.com.",
        ],
      },
      {
        title: "Chats y Telegram",
        body: [
          "En la web, los chats con sesión iniciada se guardan en tu cuenta. Los chats de invitados permanecen en tu navegador.",
          "El bot de Telegram de BA Eventos usa IA y puede conservar los chats hasta 30 días. No incluyas información personal sensible en un mensaje.",
        ],
      },
      {
        title: "Analítica del producto",
        body: [
          "En baeventos.com, Cloudflare Web Analytics cuenta visitas sin cookies y PostHog registra visitas y eventos limitados del producto con campos de formulario ocultos.",
        ],
      },
      {
        title: "Conservación y tus opciones",
        body: [
          `Podés eliminar tu cuenta, perfil, eventos guardados y conversaciones desde Perfil, o usar la opción ${UI_MESSAGES_ES.nav_feedback} para enviarnos una solicitud de privacidad.`,
        ],
      },
    ],
  },
  newsletter: {
    signup: {
      heading: "¿Qué hacemos este finde?",
      subtitle:
        "Cada jueves al mediodía te mandamos una selección corta de planes de cultura independiente en Buenos Aires para el fin de semana, con opciones gratis.",
      emailLabel: "Email",
      emailPlaceholder: "vos@email.com",
      submitButton: "Recibir los planes",
      submittingButton: "Enviando…",
      reassurance:
        "Un email por semana. Sin spam y nunca vendemos tu dirección. Te das de baja en un clic.",
      sampleToggleOpen: "Ver un ejemplo",
      sampleToggleClose: "Ocultar ejemplo",
      sampleEyebrow: "Ejemplo del correo de los jueves",
      sampleSubject: "Este finde en Buenos Aires: planes independientes",
      sampleFooterNote:
        "Cada jueves seleccionamos eventos verificados de salas chicas, centros culturales, cine, ferias y teatro independiente.",
      successTitle: "Revisá tu email para confirmar",
      successBody: (email: string) =>
        `Te mandamos un enlace de confirmación a ${email}. Abrilo para empezar a recibir los planes del jueves (si no llega, revisá spam o promociones).`,
      invalidEmail: "Ingresá un email con formato nombre@dominio.com.",
      rateLimited: "Demasiados intentos seguidos. Probá de nuevo en un minuto.",
      genericError: "No pudimos registrar tu email ahora. Probá de nuevo.",
    },
    confirm: {
      pageTitle: "Confirmar suscripción | BA Eventos",
      readyTitle: "Confirmá tu suscripción al correo de los jueves",
      readyBody:
        "Tocá el botón para activar «Este finde en Buenos Aires» y recibir nuestra selección semanal de cultura independiente.",
      confirmButton: "Sí, quiero recibir los planes",
      loadingTitle: "Confirmando tu suscripción…",
      loadingBody: "Un segundo mientras activamos tu envío de los jueves.",
      confirmedTitle: "¡Listo! Ya estás en la lista para este jueves",
      confirmedBody:
        "Cada jueves al mediodía vas a recibir nuestra selección semanal de cultura independiente en Buenos Aires. Podés darte de baja cuando quieras con un clic.",
      invalidTitle: "Este enlace venció o ya fue usado",
      invalidBody:
        "Si todavía no recibís el correo semanal, volvé a ingresar tu email desde la agenda para recibir un enlace nuevo.",
      errorTitle: "No pudimos confirmar ahora",
      errorBody:
        "Hubo un problema temporal al confirmar tu suscripción. Tu enlace sigue vigente: probá de nuevo en un momento.",
      retryButton: "Reintentar",
      backToAgenda: "Ver la agenda del finde",
      prefsHeading: "Opcional: contanos qué te interesa más",
      prefsBody:
        "Por ahora enviamos una edición semanal para toda la ciudad. Elegir tus barrios y tipos de eventos favoritos nos ayuda a armar ediciones personalizadas más adelante.",
      barriosLabel: "Barrios favoritos (podés elegir hasta 3)",
      kindsLabel: "Tipos de eventos (podés elegir hasta 5)",
      freeLabel:
        "Priorizar planes gratis cuando armemos ediciones personalizadas",
      savePrefsButton: "Guardar preferencias",
      savingPrefsButton: "Guardando…",
      savedPrefsNotice: "Preferencias guardadas. ¡Nos vemos el jueves!",
      prefsError: "No pudimos guardar tus preferencias. Probá de nuevo.",
    },
    confirmEmail: {
      subject: "Confirmá tu suscripción a BA Eventos",
      preheader:
        "Tocá el botón para recibir cada jueves nuestra selección independiente en Buenos Aires.",
      heading: "Confirmá tu email para recibir los planes del finde",
      body: "Pediste recibir «Este finde en Buenos Aires», un email cada jueves al mediodía con planes verificados de cultura independiente. Tocá el botón para confirmar.",
      button: "Confirmar suscripción",
      expiry:
        "Este enlace vence en 48 horas. Si no pediste este correo, podés ignorarlo.",
      footer: "BA Eventos · Cultura independiente en la Ciudad de Buenos Aires",
    },
    digestEmail: {
      subjectPrefix: "Este finde en Buenos Aires",
      preheader:
        "Planes verificados de cultura independiente en Buenos Aires para este fin de semana.",
      eyebrow: "ESTE FINDE EN BUENOS AIRES",
      intro:
        "Planes verificados de cultura independiente para salir entre viernes y domingo en la Ciudad de Buenos Aires.",
      ctaAgenda: "Ver toda la agenda del finde",
      viewEvent: "Ver detalles",
      freeLabel: "Gratis",
      payWhatYouCanLabel: "A la gorra",
      doorsLabel: "Puerta",
      timeTbaLabel: "Horario a confirmar",
      unsubscribeLabel: "Darse de baja en un clic",
      legalNotice:
        "Recibís este correo porque confirmaste tu suscripción en baeventos.com. Podés cancelar la suscripción en cualquier momento desde el enlace de baja (Decreto 1558/2001, art. 27) o escribiendo a hola@baeventos.com.",
    },
  },
  chatSuggestions: {
    alternativesPrompt: "mostrame algunas opciones alternativas",
    showAlternativesLabel: "Ver alternativas",
    moreChillLabel: "Algo más tranquilo",
    moreChillPrompt: "algo más tranquilo y relajado",
    moreEnergyLabel: "Más energía",
    moreEnergyPrompt: "algo con más energía y movimiento",
    differentAreaLabel: "Otra zona",
    differentAreaPrompt: (neighborhood: string) =>
      `algo similar pero no en ${neighborhood}`,
    moreBudgetLabel: "Más económico",
    moreBudgetPrompt: "algo más económico",
    paidOptionsLabel: "Con entrada",
    paidOptionsPrompt: "algo similar con entrada paga",
    tonightLabel: "Esta noche",
    tonightPrompt: "esta noche",
    weekendLabel: "Este finde",
    weekendPrompt: "este fin de semana",
    freeOnlyLabel: "Solo gratis",
    freeOnlyPrompt: "solo gratis",
    inNeighborhoodLabel: (neighborhood: string) => `En ${neighborhood}`,
    inNeighborhoodPrompt: (neighborhood: string) => `en ${neighborhood}`,
    anyNeighborhoodLabel: "En cualquier barrio",
    anyNeighborhoodPrompt: "lo mismo pero en cualquier barrio",
    expandWeekLabel: "Ver toda la semana",
    expandWeekPrompt: "ampliá la búsqueda a toda esta semana",
    includePaidLabel: "Incluir con entrada",
    includePaidPrompt: "lo mismo pero incluyendo eventos pagos",
    fallbackTonightLabel: "¿Qué hay esta noche?",
    fallbackTonightPrompt: "qué hay esta noche",
    fallbackWeekLabel: "Esta semana",
    fallbackWeekPrompt: "eventos esta semana",
    fallbackMusicLabel: "Música en vivo",
    fallbackMusicPrompt: "música en vivo esta semana",
    fallbackTheaterLabel: "Teatro",
    fallbackTheaterPrompt: "teatro esta semana",
  },
  chatAgent: {
    clarifications: {
      which_event: "¿Sobre qué evento preguntás?",
      which_day: "¿Qué día te interesa?",
      which_time: "¿A qué hora te queda bien?",
      which_neighborhood: "¿Qué barrio preferís?",
      which_category: "¿Qué tipo de evento buscás?",
      which_venue: "¿A qué lugar te referís?",
      budget: "¿Cuál es tu presupuesto?",
    },
    fallbackError: "Algo salió mal. Probá de nuevo.",
    noOtherOptions: "No encontré otras opciones que coincidan con tu búsqueda.",
    directionsFollowUp: "Abrí el mapa para ver cómo llegar.",
    startTimeUnconfirmed: "La publicación no confirma la hora de inicio.",
    searchStatus: {
      defaultNoun: "eventos",
      categories: {
        music: "música",
        theater: "teatro",
        dance: "danza",
        film: "cine",
        art: "arte",
        literature: "literatura",
        comedy: "comedia",
        workshops: "talleres",
        fairs: "ferias",
      },
      times: {
        now: "ahora",
        today: "hoy",
        tonight: "esta noche",
        tomorrow: "mañana",
        weekend: "este finde",
        week: "esta semana",
      },
      freeSubject: (noun: string) => `${noun} gratis`,
      atVenue: (venue: string) => `en ${venue}`,
      inNearbyBarrios: (barrios: string) => `por ${barrios} y alrededores`,
      inBarrios: (barrios: string) => `en ${barrios}`,
      searching: (parts: string) => `Buscando ${parts}…`,
    },
  },
};
