export class HttpError extends Error {
  readonly status: number;
  readonly body: { readonly message: string };
  constructor(status: number, body: { readonly message: string }) {
    super(body.message);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
  }
}

export class Redirect extends Error {
  readonly status: number;
  readonly location: string;
  constructor(status: number, location: string) {
    super(`Redirect ${status} -> ${location}`);
    this.name = "Redirect";
    this.status = status;
    this.location = location;
  }
}

export function error(
  status: number,
  body: string | { readonly message: string }
): never {
  throw new HttpError(
    status,
    typeof body === "string" ? { message: body } : body
  );
}

export function redirect(status: number, location: string): never {
  throw new Redirect(status, location);
}

export function json(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return new Response(JSON.stringify(data), { ...init, headers });
}

export interface RequestEvent<
  Params extends Record<string, string | undefined> = Record<
    string,
    string | undefined
  >,
> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Params;
  readonly locals: App.Locals;
  readonly platform?: App.Platform | undefined;
  readonly cookies: {
    readonly getAll: () => Array<{ name: string; value: string }>;
    readonly set: (...args: ReadonlyArray<unknown>) => void;
    readonly delete: (...args: ReadonlyArray<unknown>) => void;
    readonly get: (name: string) => string | undefined;
  };
  readonly getClientAddress: () => string;
  readonly fetch?: typeof fetch;
  readonly setHeaders?: (headers: Record<string, string>) => void;
}

export type RequestHandler<
  Params extends Record<string, string | undefined> = Record<
    string,
    string | undefined
  >,
> = (event: RequestEvent<Params>) => Promise<Response> | Response;
