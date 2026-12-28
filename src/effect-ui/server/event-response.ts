import { Cause, Effect } from "effect";

import {
  EventReadError,
  PublicEventNotFound,
  type PublicEventReadError,
} from "#features/events/api/crud.server.ts";

import { CatalogUnavailableError } from "../services/CatalogFeed.ts";

export const UNAVAILABLE_HEADERS = {
  "cache-control": "no-store",
  "retry-after": "30",
};

export const EVENT_UNAVAILABLE_MESSAGE = "Event temporarily unavailable";

// Cloudflare's D1 error list and Workers runtime errors supply the infrastructure phrases.
const readFailurePatterns = [
  ["overloaded", /^D1 DB is overloaded\b/i],
  [
    "connection_lost",
    /^(Network connection lost|Replica disconnected from primary)\b/i,
  ],
  [
    "storage_reset",
    /^(Internal error (in|while starting up) D1 DB storage caused object to be reset|D1 DB reset because its code was updated)\b/i,
  ],
  [
    "cross_request_io",
    /^Cannot perform I\/O on behalf of a different request\b/i,
  ],
  ["timeout", /^D1 DB storage operation exceeded timeout\b/i],
  ["missing_binding", /^Missing DB binding$/],
  ["invalid_statement", /^No SQL statements detected\./i],
  [
    "account_storage_limit",
    /^Your account has exceeded D1's maximum account storage limit\b/i,
  ],
  ["database_size_limit", /^Exceeded maximum DB size\./i],
  [
    "daily_read_limit",
    /^Your account has exceeded D1's free tier daily row read limit\./i,
  ],
  [
    "daily_write_limit",
    /^Your account has exceeded D1's free tier daily row write limit\./i,
  ],
  [
    "remote_node_unavailable",
    /^Cannot resolve D1 DB due to transient issue on remote node\./i,
  ],
  [
    "client_disconnected",
    /^Can't read from request stream because client disconnected\./i,
  ],
  [
    "memory_limit_reset",
    /^D1 DB's isolate exceeded its memory limit and was reset\./i,
  ],
  ["cpu_limit_reset", /^D1 DB exceeded its CPU time limit and was reset\./i],
  [
    "response_size_limit",
    /^D1 query result exceeded the maximum response size limit of 50 MB\b/i,
  ],
] as const;

const builtInErrorNames = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "AggregateError",
  "EvalError",
  "URIError",
  "InternalError",
  "DOMException",
  "CompileError",
  "LinkError",
  "RuntimeError",
]);
const knownErrorTags = new Set([
  "EventReadError",
  "PublicEventNotFound",
  "CatalogUnavailableError",
  "CatalogNotFoundError",
  "AuthActionError",
  "ChatBackendError",
  "TimeoutError",
  "NoSuchElementError",
  "IllegalArgumentError",
  "ExceededCapacityError",
  "UnknownError",
]);

const d1ErrorCodes = new Set([
  "D1_ERROR",
  "D1_EXEC_ERROR",
  "D1_TYPE_ERROR",
  "D1_COLUMN_NOTFOUND",
]);
// SQLite's documented primary and extended error codes (rescode.html), without SQLITE_.
const sqliteErrorCodes = new Set(
  `
  ABORT AUTH BUSY CANTOPEN CONSTRAINT CORRUPT EMPTY ERROR FORMAT FULL INTERNAL
  INTERRUPT IOERR LOCKED MISMATCH MISUSE NOLFS NOMEM NOTADB NOTFOUND NOTICE PERM
  PROTOCOL RANGE READONLY SCHEMA TOOBIG WARNING
  ABORT_ROLLBACK AUTH_USER BUSY_RECOVERY BUSY_SNAPSHOT BUSY_TIMEOUT
  CANTOPEN_CONVPATH CANTOPEN_DIRTYWAL CANTOPEN_FULLPATH CANTOPEN_ISDIR
  CANTOPEN_NOTEMPDIR CANTOPEN_SYMLINK
  CONSTRAINT_CHECK CONSTRAINT_COMMITHOOK CONSTRAINT_DATATYPE CONSTRAINT_FOREIGNKEY
  CONSTRAINT_FUNCTION CONSTRAINT_NOTNULL CONSTRAINT_PINNED CONSTRAINT_PRIMARYKEY
  CONSTRAINT_ROWID CONSTRAINT_TRIGGER CONSTRAINT_UNIQUE CONSTRAINT_VTAB
  CORRUPT_INDEX CORRUPT_SEQUENCE CORRUPT_VTAB
  ERROR_MISSING_COLLSEQ ERROR_RETRY ERROR_SNAPSHOT
  IOERR_ACCESS IOERR_AUTH IOERR_BEGIN_ATOMIC IOERR_BLOCKED IOERR_CHECKRESERVEDLOCK
  IOERR_CLOSE IOERR_COMMIT_ATOMIC IOERR_CONVPATH IOERR_CORRUPTFS IOERR_DATA
  IOERR_DELETE IOERR_DELETE_NOENT IOERR_DIR_CLOSE IOERR_DIR_FSYNC IOERR_FSTAT
  IOERR_FSYNC IOERR_GETTEMPPATH IOERR_LOCK IOERR_MMAP IOERR_NOMEM IOERR_RDLOCK
  IOERR_READ IOERR_ROLLBACK_ATOMIC IOERR_SEEK IOERR_SHMLOCK IOERR_SHMMAP
  IOERR_SHMOPEN IOERR_SHMSIZE IOERR_SHORT_READ IOERR_TRUNCATE IOERR_UNLOCK
  IOERR_VNODE IOERR_WRITE
  LOCKED_SHAREDCACHE LOCKED_VTAB NOTICE_RECOVER_ROLLBACK NOTICE_RECOVER_WAL
  READONLY_CANTINIT READONLY_CANTLOCK READONLY_DBMOVED READONLY_DIRECTORY
  READONLY_RECOVERY READONLY_ROLLBACK WARNING_AUTOINDEX
`
    .trim()
    .split(/\s+/)
);

const unreadable = Symbol("unreadable error property");
function errorProperty(error: Error | DOMException, property: string): unknown {
  try {
    return Reflect.get(error, property);
  } catch {
    return unreadable;
  }
}

// Keep source locations, not function names, paths, URLs, or native/eval text.
const frameSource = String.raw`(?:file:\/\/)?\/?(?:[\w.%@+-]+\/)*((?:[\w.-]+\.[cm]?[jt]sx?|cloudflare-internal:d1-api):\d{1,9}:\d{1,9})`;
const stackFrame = new RegExp(
  String.raw`^ {4}at (?:async )?(?:${frameSource}|(?:new )?[\w$.<>/~:-]+ \(${frameSource}\))$`
);

function safeFrames(
  error: Error | DOMException,
  name: unknown,
  message: unknown
) {
  // A multiline message can contain a syntactically valid frame. Remove the full V8 header first.
  const headerName = name === undefined ? "Error" : name;
  const headerMessage = message === undefined ? "" : message;
  if (typeof headerName !== "string" || typeof headerMessage !== "string")
    return;
  const header =
    headerName && headerMessage
      ? `${headerName}: ${headerMessage}`
      : headerName || headerMessage;
  const stack = errorProperty(error, "stack");
  if (!header || typeof stack !== "string" || !stack.startsWith(`${header}\n`))
    return;

  const frames: string[] = [];
  for (const line of stack.slice(header.length + 1).split("\n")) {
    if (!line.startsWith("    at ")) break;
    const match = stackFrame.exec(line);
    const location = match?.[1] ?? match?.[2];
    if (location) frames.push(location);
    if (frames.length === 6) break;
  }
  return frames.length ? frames : undefined;
}

function describeError(error: Error | DOMException) {
  const name = errorProperty(error, "name");
  const message = errorProperty(error, "message");
  const tag = errorProperty(error, "_tag");
  const type =
    error instanceof DOMException
      ? "DOMException"
      : typeof tag === "string" && knownErrorTags.has(tag)
        ? tag
        : typeof name === "string" && builtInErrorNames.has(name)
          ? name
          : "other";
  const text = typeof message === "string" ? message : "";
  const detail = text.replace(/^D1_ERROR:\s*/i, "");
  const reason =
    error instanceof Cause.TimeoutError
      ? "timeout"
      : (readFailurePatterns.find(([, pattern]) => pattern.test(detail))?.[0] ??
        "unrecognized");
  const codes = new Set<string>();
  for (const [code, sqliteCode] of text.matchAll(
    /\b(?:D1_[A-Z0-9_]+|SQLITE_([A-Z0-9_]+))\b/g
  )) {
    if (!d1ErrorCodes.has(code) && !sqliteErrorCodes.has(sqliteCode ?? ""))
      continue;
    codes.add(code);
    if (codes.size === 3) break;
  }
  return {
    reason,
    type,
    codes: codes.size ? [...codes] : undefined,
    frames: safeFrames(error, name, message),
  };
}

function describeErrorChain(error: unknown) {
  const chain: Array<{
    reason: string;
    type?: string;
    codes?: string[] | undefined;
    frames?: string[] | undefined;
  }> = [];
  const seen = new Set<Error | DOMException>();
  for (let depth = 0; depth < 8; depth++) {
    if (!(error instanceof Error) && !(error instanceof DOMException)) {
      chain.push({ reason: "non_error", type: typeof error });
      return chain;
    }
    if (seen.has(error)) {
      chain.push({ reason: "cause_cycle" });
      return chain;
    }
    seen.add(error);
    chain.push(describeError(error));
    const nested = errorProperty(error, "cause");
    if (nested === undefined || nested === unreadable) return chain;
    error = nested;
  }
  chain.push({ reason: "cause_depth_limit" });
  return chain;
}

export const describeFailureCause = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) => {
    if (Cause.isDieReason(reason))
      return { defect: describeErrorChain(reason.defect) };
    if (!Cause.isFailReason(reason)) return { kind: reason._tag };
    const error = reason.error;
    const underlying =
      error instanceof EventReadError
        ? errorProperty(error, "cause")
        : unreadable;
    return {
      failure: describeErrorChain(
        underlying === unreadable ? error : underlying
      ),
    };
  });

export function readEventForResponse<A>(
  read: () => Effect.Effect<A, PublicEventReadError>,
  surface: "page" | "api" | "discovery-api"
): Effect.Effect<A, PublicEventNotFound | CatalogUnavailableError> {
  return Effect.suspend(read).pipe(
    Effect.timeout("2 seconds"),
    Effect.catchCause(
      (
        cause
      ): Effect.Effect<
        never,
        PublicEventNotFound | CatalogUnavailableError
      > => {
        const [reason] = cause.reasons;
        if (
          cause.reasons.length === 1 &&
          reason &&
          Cause.isFailReason(reason) &&
          reason.error instanceof PublicEventNotFound
        )
          return Effect.fail(reason.error);
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
        return Effect.gen(function* () {
          yield* Effect.logError("Public event read failed", {
            surface,
            cause: JSON.stringify(describeFailureCause(cause)),
          });
          return yield* new CatalogUnavailableError({
            message: EVENT_UNAVAILABLE_MESSAGE,
          });
        });
      }
    )
  );
}
