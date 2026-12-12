declare module "virtual:@effect/ui/document" {
  import type { Rendered } from "@effect/ui/html/HtmlServer";

  export const document: (rendered: Rendered<unknown>) => string;
}
