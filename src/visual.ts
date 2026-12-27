import { chromium } from "playwright";
import { prepareComparison } from "./app.ts";

type View = {
  width: 390 | 1280;
  height: 720;
  status: "unavailable" | "unstable" | "changed" | "identical";
  changed_pixels: number | null;
};

async function difference(width: number, images: string[]) {
  const browser = await chromium.launch({ timeout: 5000 });
  const timer = setTimeout(() => void browser.close().catch(() => {}), 3000);
  try {
    const page = await browser.newPage({
      offline: true,
      serviceWorkers: "block",
    });
    return await page.evaluate(
      async ({ width, images }) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = 720;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        async function decode(png: string) {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          if (
            image.naturalWidth !== width ||
            image.naturalHeight !== canvas.height
          )
            throw new Error();
          context.clearRect(0, 0, width, canvas.height);
          context.drawImage(image, 0, 0);
          const pixels = context.getImageData(0, 0, width, canvas.height).data;
          return new Uint32Array(pixels.buffer);
        }
        const baseline = await decode(images[0]);
        const candidate = await decode(images[1]);
        const baselineRepeat = await decode(images[2]);
        const candidateRepeat = await decode(images[3]);
        if (
          baseline.some((pixel, i) => pixel !== baselineRepeat[i]) ||
          candidate.some((pixel, i) => pixel !== candidateRepeat[i])
        )
          return null;
        let count = 0;
        for (let i = 0; i < baseline.length; i++)
          if (baseline[i] !== candidate[i]) count++;
        return count;
      },
      { width, images },
    );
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
    const count =
      images.length === runs.length
        ? await difference(width, images).catch(() => undefined)
        : undefined;
    if (count === undefined)
      views.push({ ...size, status: "unavailable", changed_pixels: null });
    else if (count === null)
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

if (import.meta.main) {
  try {
    if (process.argv.length !== 5) throw new Error();
    const result = await compareVisual(
      process.argv[2],
      process.argv[3],
      process.argv[4],
    );
    console.log(JSON.stringify(result));
    if (result.views.some((view) => view.changed_pixels === null))
      process.exitCode = 3;
    else if (result.views.some((view) => view.status === "changed"))
      process.exitCode = 1;
  } catch {
    console.error("Invalid visual input");
    process.exitCode = 2;
  }
}
