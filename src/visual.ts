import { chromium } from "playwright";
import { prepareComparison } from "./app.ts";

type View = {
  width: 390 | 1280;
  height: 720;
  status: "unavailable" | "unstable" | "changed" | "identical";
  changed_pixels: number | null;
};

function changedPixels([
  baseline,
  candidate,
  baselineRepeat,
  candidateRepeat,
]: Uint32Array[]) {
  if (
    baseline.some((pixel, i) => pixel !== baselineRepeat[i]) ||
    candidate.some((pixel, i) => pixel !== candidateRepeat[i])
  )
    return null;
  let count = 0;
  for (let i = 0; i < baseline.length; i++)
    if (baseline[i] !== candidate[i]) count++;
  return count;
}

async function difference(width: number, images: string[]) {
  const browser = await chromium.launch({ timeout: 5000 });
  const timer = setTimeout(() => void browser.close().catch(() => {}), 3000);
  try {
    const page = await browser.newPage({
      offline: true,
      serviceWorkers: "block",
    });
    const samples: Uint32Array[] = [];
    for (const png of images) {
      const pixels = await page.evaluate(
        async ({ width, png }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          if (image.naturalWidth !== width || image.naturalHeight !== 720)
            throw new Error();
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = 720;
          const context = canvas.getContext("2d", {
            willReadFrequently: true,
          })!;
          context.drawImage(image, 0, 0);
          return new Uint32Array(
            context.getImageData(0, 0, width, 720).data.buffer,
          );
        },
        { width, png },
      );
      if (!(pixels instanceof Uint32Array) || pixels.length !== width * 720)
        throw new Error();
      samples.push(pixels);
    }
    return changedPixels(samples);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

export async function compareVisual(
  baselineOrigin: string,
  candidateOrigin: string,
  configPath: string,
) {
  const capture = await prepareComparison(
    baselineOrigin,
    candidateOrigin,
    configPath,
  );
  const views: View[] = [];
  const runs = ["baseline", "candidate", "baseline", "candidate"] as const;
  for (const width of [390, 1280] as const) {
    const images: string[] = [];
    for (const side of runs) {
      const png = await capture(side, width);
      if (png) images.push(png.toString("base64"));
    }
    const size = { width, height: 720 } as const;
    let count;
    try {
      if (images.length !== runs.length) throw new Error();
      count = await difference(width, images);
    } catch {
      views.push({ ...size, status: "unavailable", changed_pixels: null });
      continue;
    }
    if (count === null)
      views.push({ ...size, status: "unstable", changed_pixels: null });
    else
      views.push({
        ...size,
        status: count ? "changed" : "identical",
        changed_pixels: count,
      });
  }
  return { version: 1 as const, views };
}

export function visualExitCode({ views }: { views: View[] }) {
  if (views.some((view) => view.changed_pixels === null)) return 3;
  return views.some((view) => view.status === "changed") ? 1 : 0;
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 5) throw new Error();
    const result = await compareVisual(
      process.argv[2],
      process.argv[3],
      process.argv[4],
    );
    console.log(JSON.stringify(result));
    process.exitCode = visualExitCode(result);
  } catch {
    console.error("Invalid visual input");
    process.exitCode = 2;
  }
}
