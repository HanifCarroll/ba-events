export interface HttpError {
  readonly status: number;
  readonly body: { readonly message: string };
}

export interface Redirect {
  readonly status: number;
  readonly location: string;
}

export function error(
  status: number,
  body: string | { readonly message: string }
): never {
  const err: HttpError = {
    status,
    body: typeof body === "string" ? { message: body } : body,
  };
  throw err;
}

export function redirect(status: number, location: string): never {
  const redir: Redirect = { status, location };
  throw redir;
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
    readonly set: (...args: any[]) => void;
    readonly delete: (...args: any[]) => void;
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
