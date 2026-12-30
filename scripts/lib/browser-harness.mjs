import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";

/** Creates a temporary self-signed TLS certificate for loopback HTTPS checks. */
export async function withSelfSignedCert(prefix, fn) {
  const scratch = await mkdtemp(join(tmpdir(), prefix));
  const previousCert = process.env.ATLAS_CERT;
  const previousKey = process.env.ATLAS_KEY;
  try {
    process.env.ATLAS_CERT = join(scratch, "cert.pem");
    process.env.ATLAS_KEY = join(scratch, "key.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-keyout",
        process.env.ATLAS_KEY,
        "-out",
        process.env.ATLAS_CERT,
      ],
      { stdio: "ignore" }
    );
    return await fn({
      certPath: process.env.ATLAS_CERT,
      keyPath: process.env.ATLAS_KEY,
    });
  } finally {
    if (previousCert === undefined)
      Reflect.deleteProperty(process.env, "ATLAS_CERT");
    else process.env.ATLAS_CERT = previousCert;
    if (previousKey === undefined)
      Reflect.deleteProperty(process.env, "ATLAS_KEY");
    else process.env.ATLAS_KEY = previousKey;
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Launches headless Chromium, honoring PLAYWRIGHT_BROWSERS_PATH when set. */
export function launchChromium(options = {}) {
  const { channel, ...rest } = options;
  const useChannel =
    channel && !process.env.PLAYWRIGHT_BROWSERS_PATH ? { channel } : {};
  return chromium.launch({ headless: true, ...useChannel, ...rest });
}

/** Boots Chromium and the built Effect UI app over local HTTPS with seeded D1 fixtures. */
export async function withLoopbackApp(options, fn) {
  const {
    fixture = "event-funnel",
    prefix = "ba-browser-",
    publicEnv = {},
    launchOptions = {},
  } = options ?? {};
  return withSelfSignedCert(prefix, async () => {
    const { posters, withLocalApp } =
      await import("../../tests/atlas/local-app.mjs");
    const browser = await launchChromium(launchOptions);
    try {
      return await withLocalApp(
        await posters(browser),
        fixture,
        ({ origin, mail, db }) => fn({ browser, origin, mail, db }),
        publicEnv
      );
    } finally {
      await browser.close();
    }
  });
}
