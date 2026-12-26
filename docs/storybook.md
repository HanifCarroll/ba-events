# Component stories

Effect UI story and scene tests live under `src/effect-ui/stories/` (for example, `EventCard.stories.test.ts` and `ChatInput.stories.test.ts`) and share synthetic fixtures in `src/effect-ui/stories/fixtures.ts`.

```sh
bun run test:stories     # deterministic Effect UI story tests in Spanish and English
bun run test:effect-ui   # all Effect UI unit, route, and story tests
```

## Locale coverage

Each story passes an explicit `locale` prop (`"es"` or `"en"`) and renders bilingual strings from `src/shared/copy/`. No database credentials, external network calls, or separate translation build step are needed.

## Adding a story

Use the shared fixture factories in `src/effect-ui/stories/fixtures.ts`, keep dates and service responses deterministic, and exercise both `"es"` and `"en"` locales when verifying localized UI labels.
