# Deployment

Production deploys only from the `deploy` job in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). The job runs for a push to `main` after the `Secret scan` job and either the fresh parallel check jobs (`Static checks`, `Unit and D1 tests (1/3..3/3)`, `Tear DO concurrency (chat-delivery, telegram-inbox, chat-delivery-client-system)`, and `Build and browser smoke`) or a verified PR check reuse (`Check PR reuse` via `.github/scripts/tested-pr.mjs`, requiring the merged commit tree to match the latest passing `pull_request` run on that PR targeting `main`). Pull requests and other branches run the checks but never deploy. On `main`, a running deploy is never cancelled. GitHub keeps at most one running and one pending run: a newer push waits as the pending run, and a later push replaces it. So not every commit deploys on its own, but the newest push always runs and deploys everything on `main` up to it. Re-running an older `main` run from the Actions page deploys that older commit over newer code, so do it only to roll back on purpose. GitHub matches branch names without regard to case, so a branch named `Main` or `MAIN` would deploy too.

Cloudflare Workers Builds is disconnected and does not deploy on push; do not reconnect it, because it would deploy every push whatever CI says. Trigger.dev is no longer used: its scheduled jobs moved to the `baeventos-jobs` Worker on 2026-11-15.

## Order

The job builds the Effect UI web Worker. It then runs `bun scripts/check-production-bindings.ts`, which verifies the production resource manifest (`src/shared/config/cloudflare-resources.ts`) and `alchemy.run.ts` bind `baeventos-production` without staging drift or empty-string secret defaults. Next, `bun run migrate:production` applies pending D1 migrations to `baeventos-production` before any Worker runs code that needs them. A new migration must therefore work with the Workers still running the previous release. If Wrangler fails, the job stops before deploying. Finally, `bun run cloudflare:deploy` deploys the five Cloudflare Workers and their bindings as one Alchemy stack. This command does not apply migrations:

1. `baeventos` (`Web`)
2. `baeventos-chat-delivery` (`ChatDeliveryWorker`)
3. `baeventos-jobs` (`JobsWorker`), the scheduled import, enrichment, and retention Workflows
4. `baeventos-mcp` (`McpWorker`), served at `https://mcp.baeventos.com/mcp` in production
5. `baeventos-telegram` (`TelegramWorker`)

Wrangler is the only migration runner for staging and production. It records applied files in `d1_migrations`. Alchemy still manages the existing D1 resource and Worker bindings but does not apply schema changes. Leave `__alchemy_migrations` in place as historical bookkeeping; do not add entries to it or restore Alchemy migrations on rollback. See [D1 schema migrations](d1.md#schema-migrations).

Externally-managed Cloudflare Worker secrets are preserved automatically because `alchemy.run.ts` only attaches a secret binding when the deploy environment explicitly provides a non-empty value.

## Staging releases

CI does not deploy staging. Build the web Worker with `bun run build`, then run `bun run alchemy:deploy:staging` from the repository root. It runs Wrangler against `baeventos-staging` before deploying the staging stack and stops if the migration step fails. Release commands run without prompts because Wrangler exits successfully when an operator declines the migration prompt.

## Settings

The job reads these GitHub repository settings:

| Kind | Name | Use |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Alchemy deploys and Wrangler D1 migrations. It must be allowed to deploy all five Workers, their Workflows and the jobs Worker's Browser Rendering binding, update the `baeventos.com` routes, attach the `mcp.baeventos.com` custom domain, and edit D1, Vectorize, and R2 (the bindings below). |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Wrangler account. |
| Variable | `PUBLIC_POSTHOG_KEY`, `PUBLIC_POSTHOG_HOST` | Public values compiled into the web build. |

## Data bindings

Since the D1 cutover, production stores its data on Cloudflare. Each Worker needs the bindings for its own data paths. Missing bindings never select another backend.

| Worker | Bindings |
| --- | --- |
| `baeventos` | D1 `DB` (`baeventos-production`), Vectorize `VECTORIZE` (`baeventos-events`), R2 `ARTWORK` (`baeventos-artwork`), `send_email` `EMAIL` (`alerts@` and `accounts@baeventos.com`) |
| `baeventos-mcp` | `DB`, `VECTORIZE` |
| `baeventos-telegram` | `DB`, `VECTORIZE` |
| `baeventos-jobs` | `DB`, `VECTORIZE`, R2 `INTAKE_EVIDENCE` (`baeventos-intake-evidence`) and `INTAKE_ARTWORK` (`baeventos-artwork`); workers.dev serves only the intake API |
| `baeventos-chat-delivery` | None; it reaches data through `baeventos` |

`baeventos-mcp` is the public event-discovery MCP endpoint. Production serves it from the custom domain `mcp.baeventos.com` at `https://mcp.baeventos.com/mcp`; its `workers.dev` URL stays enabled for older clients. Staging stays on its `workers.dev` URL.

Production reads: `bin/ba-d1-read.sh "SELECT ..."` (it refuses anything but reads). Writes are reviewed `.sql` files run with `bunx wrangler d1 execute baeventos-production --remote --config wrangler.jsonc --file <file>`.

**`DB_READ_ONLY`.** While the secret `DB_READ_ONLY` is `1`, data writes are frozen, for the cutover window or a later migration that needs a freeze:

- On `baeventos`, any write request answers 503 with `Retry-After`. Reads, sign-in and sign-out, and guest chat (whose history lives in the browser) keep working. A signed-in chat turn is refused.
- On `baeventos-telegram`, webhooks answer 503, so Telegram retries them later, and its crons do nothing.
- On `baeventos-jobs`, the crons start nothing, and the intake API serves only its read operations.

Set it with `printf 1 | bunx wrangler secret put DB_READ_ONLY --config <config>`, and end it with `bunx wrangler secret delete DB_READ_ONLY --config <config>`.

Each Worker keeps its runtime variables and secrets in its own Cloudflare Settings → Variables & Secrets. Do not copy runtime secrets into GitHub. Configure the same `CHAT_DELIVERY_SECRET` on `baeventos` and `baeventos-chat-delivery`; see [chat streaming](chat-streaming.md).

## Jobs Worker

`baeventos-jobs` has no routes and no `workers.dev` URL. Cron Triggers (`triggers.crons`, UTC) call its `scheduled()` handler, which starts an ordinary Workflow instance with one ID per firing (`src/jobs-worker/schedule.ts`). Ordinary instances have no overall deadline; Workflow binding `schedules` were not used because their instances get only a one-hour budget.

| Workflow | Schedule | Buenos Aires | Work |
| --- | --- | --- | --- |
| `baeventos-daily-scrape` | `0 9 * * *` | 06:00 | Meetup, BA Tourism, and Luma imports, one retried step each, run concurrently so a hung source cannot delay the others; then finalization and enrichment of the new events |
| `baeventos-guest-retention` | `0 10 * * *` | 07:00 | Delete guest lifecycle and transcript rows older than 30 days |
| `baeventos-enrichment-catchup` | `0 13 * * *` | 10:00 | Retry failed enrichment once and drain the pending backlog |
| `baeventos-source-check` | none | | Manual no-write catalog read of each source |

Two more crons run in `scheduled()` itself (`CRON_TASKS`): `mark-past-events` hourly (`0 * * * *`) and the Vectorize reconcile at 03:00 Buenos Aires (`0 6 * * *`). Both require D1 and Vectorize. That makes five crons, the most a Worker may have. See [D1](d1.md#catalog).

Every step retries twice more with exponential backoff from one second (Trigger.dev's old three attempts) and keeps the old per-task time budget as its timeout. Secrets: `INTAKE_API_TOKEN` (the intake API, see [Instagram intake](instagram-intake.md)), `DEEPSEEK_API_KEY` (categorization, description extraction, translation, and facets), and `OPENAI_API_KEY` (embeddings). They reach shared code through `process.env` (`nodejs_compat_populate_process_env`). Run a job by hand with `bunx wrangler workflows trigger <workflow> --config wrangler.jobs.jsonc`, and read it with `bunx wrangler workflows instances describe <workflow> latest --config wrangler.jobs.jsonc`.

## Event credit backfill

After the event-details migration, an operator can fill missing organizer and performer credits on scheduled events. The command needs Node 24, a Wrangler login for the selected database, and `EVENT_CREDITS_DEEPSEEK_API_KEY` for that environment (it never loads `.env`). Reports contain source descriptions and are written to a new private file; do not commit them.

```sh
node scripts/event-credits.ts --staging --limit 10 --report /private/path/staging-credits.json
node scripts/event-credits.ts --production --apply --limit 100 --report /private/path/credits-batch-01.json
```

Omitting `--apply` is a dry run. Review a dry-run report first. Each apply skips already reviewed rows, including rows for which the model found no credits, and never replaces existing facts. Retry failed extractions with a new report filename. Doors are not inferred by the model: re-review their evidence and use an Instagram intake update.

## Local checks

From the repository root:

```sh
bun run cloudflare:build
bun run alchemy:plan:staging
bun run alchemy:plan:production
```

Do not run a real deploy from local checks. `bun run cloudflare:deploy` is the CI deploy step that runs after migrations. For an explicitly approved production operator release, `bun run alchemy:deploy:production` (also `bun run deploy`) runs Wrangler first and stops if migrations fail.
