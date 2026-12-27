import assert from "node:assert/strict";

export const viewports = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};

const maxPngHeight = 16_384;
const assetsTimeout = 8000;

export class PresentationError extends Error {}

export async function waitForVisualAssets(page) {
  try {
    await page.waitForLoadState("load", { timeout: assetsTimeout });
    await page.waitForFunction(
      () => {
        // A sheet may fail even when navigation reaches 'load'. Require the
        // app's theme to be applied, and every active linked sheet to be present.
        const theme = getComputedStyle(document.documentElement)
          .getPropertyValue("--color-background")
          .trim();
        return (
          theme &&
          [...document.querySelectorAll('link[rel~="stylesheet"]')].every(
            (link) =>
              link.disabled ||
              (link.media && !matchMedia(link.media).matches) ||
              (link.sheet && !link.sheet.disabled)
          )
        );
      },
      null,
      { timeout: assetsTimeout }
    );
  } catch (error) {
    if (error?.name !== "TimeoutError") throw error;
    throw new PresentationError("stylesheets not applied");
  }

  const fontsLoaded = await page.evaluate(async (timeout) => {
    let timer;
    try {
      const requirements = ['400 16px "DM Sans"', '600 32px "Newsreader"'];
      const faces = await Promise.race([
        (async () => {
          const groups = await Promise.all(
            requirements.map((font) =>
              document.fonts.load(font, "Buenos Aires · Agregá")
            )
          );
          await document.fonts.ready;
          return groups;
        })(),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve([]), timeout);
        }),
      ]);
      // fonts.ready (and fonts.check) can succeed with no matching face.
      return (
        faces.length === requirements.length &&
        faces.every(
          (group) =>
            group.length > 0 && group.every((face) => face.status === "loaded")
        ) &&
        [...document.fonts].every((face) => face.status !== "error")
      );
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }, assetsTimeout);
  if (!fontsLoaded)
    throw new PresentationError("required web fonts not loaded");
}

export async function screenshot(page, viewport, viewportOnly) {
  await waitForVisualAssets(page);
  // The app scrolls inside a fixed-height shell. Let the main scrollport and its
  // ancestors grow for the shot without changing the breakpoint or viewport.
  const restore = await page.evaluateHandle((viewportOnly) => {
    const undo = [];
    const main = document.querySelector("#main-content") ?? document.body;
    const scrollport = [...main.querySelectorAll("*"), main].find(
      (el) =>
        el instanceof HTMLElement &&
        el.clientHeight > 0 &&
        el.scrollHeight > el.clientHeight + 1 &&
        /^(auto|scroll)$/.test(getComputedStyle(el).overflowY)
    );
    if (!viewportOnly && scrollport) {
      const grow = scrollport.scrollHeight - scrollport.clientHeight;
      const chain = [];
      for (let el = scrollport; el; el = el.parentElement) {
        chain.push({
          el,
          height: el.getBoundingClientRect().height + grow,
          top: el.scrollTop,
        });
        if (el === document.body) break;
      }
      for (const { el, height, top } of chain) {
        const before = el.getAttribute("style");
        undo.push(() => {
          if (before === null) el.removeAttribute("style");
          else el.setAttribute("style", before);
          el.scrollTop = top;
        });
        el.style.setProperty("height", `${Math.ceil(height)}px`, "important");
        el.style.setProperty("overflow", "visible", "important");
      }
    }
    for (const img of document.images) {
      const box = img.getBoundingClientRect();
      if (
        !box.height ||
        !box.width ||
        (viewportOnly && (box.bottom <= 0 || box.top >= innerHeight))
      )
        continue;
      const before = img.getAttribute("loading");
      undo.push(() =>
        before === null
          ? img.removeAttribute("loading")
          : img.setAttribute("loading", before)
      );
      img.loading = "eager";
    }
    return () => {
      for (const restore of undo.reverse()) restore();
    };
  }, viewportOnly);

  try {
    const maxCssHeight = maxPngHeight / viewports[viewport].deviceScaleFactor;
    const { height, broken } = await page.evaluate(
      async ({ viewportOnly, maxCssHeight }) => {
        const images = [...document.images].filter((img) => {
          const box = img.getBoundingClientRect();
          return (
            box.height > 0 &&
            box.width > 0 &&
            box.bottom > 0 &&
            box.top < (viewportOnly ? innerHeight : maxCssHeight)
          );
        });
        // Decode the responsive candidate (and its fallback, if the app replaces it).
        await Promise.race([
          Promise.allSettled(
            images.map(async (img) => {
              try {
                await img.decode();
              } catch {
                await new Promise(requestAnimationFrame);
                await img.decode();
              }
            })
          ),
          new Promise((resolve) => setTimeout(resolve, 6000)),
        ]);
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
        return {
          height: Math.max(
            document.body.scrollHeight,
            document.documentElement.scrollHeight
          ),
          broken: images.some((img) => !img.complete || !img.naturalWidth),
        };
      },
      { viewportOnly, maxCssHeight }
    );
    assert.ok(!broken, "Visible artwork failed to decode");
    const png = await page.screenshot({
      fullPage: !viewportOnly,
      clip:
        !viewportOnly && height > maxCssHeight
          ? {
              x: 0,
              y: 0,
              width: viewports[viewport].viewport.width,
              height: maxCssHeight,
            }
          : undefined,
      scale: "device",
      animations: "disabled",
      caret: "hide",
      timeout: 20_000,
    });
    const { viewport: size, deviceScaleFactor: scale } = viewports[viewport];
    assert.equal(
      png.readUInt32BE(16),
      size.width * scale,
      "Unexpected PNG width"
    );
    assert.ok(
      png.readUInt32BE(20) <= maxPngHeight,
      "PNG exceeds Atlas height limit"
    );
    return png;
  } finally {
    await restore.evaluate((undo) => undo());
    await restore.dispose();
  }
}
