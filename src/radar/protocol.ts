/**
 * `powradar-geomet://{z}/{x}/{y}?layer=…&time=…&typeTime=…`
 *
 * A MapLibre custom protocol: for each tile it fetches the GeoMet snow-rate image and the
 * surface-precip-type image for the same bbox, recolours them into our palette (recolour.ts)
 * and hands MapLibre a ready ImageBitmap. Runs on the main thread.
 */
import { addProtocol } from "maplibre-gl";
import { GEOMET_LAYERS, getMapUrl, tileBbox3857 } from "./geomet";
import { recolourTile } from "./recolour";

const SIZE = 256;
let installed = false;

async function loadPixels(url: string, signal: AbortSignal): Promise<Uint8ClampedArray | null> {
  const res = await fetch(url, { signal });
  // GeoMet answers some errors with HTTP 200 + an XML ServiceException.
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
  const bmp = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, SIZE, SIZE);
  bmp.close();
  return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

// A fresh bitmap each time: MapLibre may close() the bitmaps it's given.
const empty = () => createImageBitmap(new ImageData(SIZE, SIZE));

export function installRadarProtocol(): void {
  if (installed) return;
  installed = true;

  addProtocol("powradar-geomet", async (params, abort) => {
    const m = /^powradar-geomet:\/\/(\d+)\/(\d+)\/(\d+)\?(.*)$/.exec(params.url);
    if (!m) throw new Error(`Bad radar tile URL: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const q = new URLSearchParams(m[4]);
    const layer = q.get("layer") ?? GEOMET_LAYERS.rate.name;
    const time = q.get("time")!;
    const typeTime = q.get("typeTime");
    const bbox = tileBbox3857(z, x, y);
    const rateStyle = layer === GEOMET_LAYERS.rateNowcast.name ? GEOMET_LAYERS.rateNowcast.style : GEOMET_LAYERS.rate.style;

    const [rate, type] = await Promise.all([
      loadPixels(getMapUrl(layer, rateStyle, time, bbox, SIZE), abort.signal),
      typeTime
        ? loadPixels(getMapUrl(GEOMET_LAYERS.type.name, GEOMET_LAYERS.type.style, typeTime, bbox, SIZE), abort.signal).catch(
            () => null, // Type is optional: without it, echoes are drawn as snow.
          )
        : Promise.resolve(null),
    ]);
    if (!rate) throw new Error("GeoMet radar tile failed");

    const out = new ImageData(SIZE, SIZE);
    const any = recolourTile(rate, type, out.data);
    return { data: any ? await createImageBitmap(out) : await empty() };
  });
}
