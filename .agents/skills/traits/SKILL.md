---
name: traits
description: >-
  Use when the user corrects an approach, expresses a reusable coding
  preference, approves an alternative idiom, or asks to remember a convention;
  when reconciling conflicting traits; and when editing TypeScript files,
  before committing or opening a PR, or during code review in a repo with
  `.agents/traits/`.
---

# Traits

Agents read, check, and update `.agents/traits/<name>.md` directly on the user's
existing agent subscriptions. Never install the `traits` npm package, configure
`traits.ts`, start a `traits` MCP server, or add OpenRouter or any external
provider API key.

## When to check traits

1. **Before and during TypeScript edits:** When working in a repo that has
   `.agents/traits/`, read all trait files relevant to the files you will edit
   and follow them as you write code.
2. **After TypeScript edits and before committing or opening a PR:** Inspect the
   changed project-owned source and relevant config files against every trait in
   `.agents/traits/`. Fix confirmed violations before committing.
3. **During code review:** Reviewers check `.agents/traits/*.md` alongside the
   repo's `AGENTS.md`, `CODING_STANDARDS.md`, or `CONTRIBUTING.md`.
4. **When capturing or updating a preference:** Whenever the user corrects an
   approach, expresses a reusable coding preference, approves a better idiom, or
   asks to remember a convention, review existing `.agents/traits/*.md` files
   before proposing a new trait or clarification.

## Capture a preference

Before completing a response to a correction, reusable preference, approved
alternative idiom, or request to remember a convention, evaluate the whole
exchange across turns for durable guidance. Approval of a better idiom can
establish a preference without the words “always” or “trait.” Err on the side of
proposing a concise trait; skip only clearly one-off decisions, transient facts,
or preferences verified as already covered in full.

Read every existing file in `.agents/traits/` before drafting:

- **Reuse** an existing trait only when its complete `requirement` and
  `applicability` already cover the preference.
- **Clarify or update** an existing trait when the new preference refines,
  narrows, or supersedes part of it—never create a duplicate or overlapping rule.
- **Create** a new `.agents/traits/<name>.md` when nothing covers it.

Apply and verify requested code changes before proposing persistence. Merely
mentioning a possible trait is not completion; propose the exact change and wait
for user approval before writing to `.agents/traits/`.

### Trait file format

Traits live in `.agents/traits/<name>.md`. The unique kebab-case `name` is the
canonical identity; use exact names in ignore directives, and update any
references after renaming. Do not add a redundant `trait-` prefix or arbitrary
metadata fields.

```markdown
---
name: example-trait-name
subject: What code or configuration this trait assesses.
requirement: The authoritative, standalone criterion.
applicability: Optional scope and exceptions; omit when redundant.
purpose: Why the requirement matters.
---

Optional Markdown examples, diffs, or advice supporting interpretation.
```

Keep each trait independently applicable. Preserve existing requirements,
exceptions, and useful examples when clarifying a rule. Examples in the Markdown
body must never hide extra obligations or contradict the frontmatter.

### Approval before saving

Present the proposed action (create, update, or merge), the target trait name,
and the exact frontmatter fields (`name`, `subject`, `requirement`, optional
`applicability`, `purpose`, plus any example snippet) with Save / Revise / Skip
choices (using `ask_question` when available, or plain text when unavailable).

- Write or edit `.agents/traits/<name>.md` only after the user approves that
  exact proposal. Permission to edit code is not permission to save a trait.
- If the user asks to revise without saying what to change, ask what to change
  rather than guessing.
- Stop without editing `.agents/traits/` if the user declines.
- After saving a new or updated trait, check the files touched in the current
  task against the saved rule and confirm compliance.

## Review work against traits

1. List and read the trait definitions in `.agents/traits/*.md`.
2. Inspect the final changed project-owned source and relevant authored
   configuration/docs. Exclude dependencies, reference clones, generated build
   output, lockfiles, Git metadata, secrets, `.env` files, credentials, and
   binaries. Whole-repository audits require an explicit request or agreed
   checkpoint; otherwise scope to the changed files and their immediate
   boundaries.
3. Confirm applicability and read surrounding context before flagging a
   violation. Honor any justified `// traits-ignore-file` exception (below).
4. Fix confirmed violations with minimal behavior-preserving changes, re-verify
   the corrected files against `.agents/traits/`, and re-run the repo's
   deterministic checks (types, lint, diagnostics, formatting, and tests). Ask
   before making behavior-changing or out-of-scope fixes, and never weaken a
   trait just to silence a finding.
5. Report confirmed findings, fixes applied, any unresolved ambiguity, and any
   decisions needed. Never report a check as clean while known violations
   remain.

### File exceptions

Use a leading directive at the top of a file only after reading the exact trait
and confirming the exception is justified; ask before overriding the user's
preference:

```ts
// traits-ignore-file <exact-trait-name>: Reason this requirement does not apply.
```

HTML supports a single-line comment before the doctype. Each directive names one
exact trait and gives a reason. It applies to the entire file. Directives after
code do not apply. Never add one merely to silence a finding.
