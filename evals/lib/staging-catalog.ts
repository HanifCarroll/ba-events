import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getPlatformProxy } from "wrangler";

import { CLOUDFLARE_STAGES } from "#shared/config/cloudflare-resources.ts";
import {
  bindTestRequestBindings,
  currentSearchBackend,
} from "#shared/lib/db/request-bindings.server.ts";

/** Live evals may only bind the staging catalog, never chat, auth, or storage resources. */
export async function openStagingCatalog(
  target: string | undefined,
  connect: (
    path: string
  ) => Promise<{ env: unknown; dispose: () => Promise<void> }> = (path) =>
    getPlatformProxy({
      configPath: path,
      remoteBindings: true,
      envFiles: [],
      persist: false,
    })
): Promise<AsyncDisposable> {
  if (target !== "--staging")
    throw new Error("Live evaluation requires --staging as its first argument");
  const staging = CLOUDFLARE_STAGES.staging;
  if (
    staging.d1.name !== "baeventos-staging" ||
    staging.vectorize.indexName !== "baeventos-events-staging"
  ) {
    throw new Error(
      "Unexpected D1 or Vectorize target in CLOUDFLARE_STAGES.staging"
    );
  }

  const dir = await mkdtemp(join(tmpdir(), "ba-eval-staging-"));
  let proxy: Awaited<ReturnType<typeof connect>> | undefined;
  async function dispose() {
    bindTestRequestBindings(null);
    try {
      await proxy?.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  try {
    const path = join(dir, "wrangler.json");
    await writeFile(
      path,
      JSON.stringify({
        name: "baeventos-eval-staging",
        account_id: staging.accountId,
        compatibility_date: staging.compatibilityDate,
        d1_databases: [
          {
            binding: staging.d1.binding,
            database_name: staging.d1.name,
            database_id: staging.d1.id,
            remote: true,
          },
        ],
        vectorize: [
          {
            binding: staging.vectorize.binding,
            index_name: staging.vectorize.indexName,
            remote: true,
          },
        ],
      })
    );
    proxy = await connect(path);
    bindTestRequestBindings(proxy.env);
    if (!currentSearchBackend().vectorize)
      throw new Error("Missing staging VECTORIZE binding");
    return { [Symbol.asyncDispose]: dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
