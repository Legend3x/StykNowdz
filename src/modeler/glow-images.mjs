/** Glowing marks' pictures, made at Done (glow.mjs): for each texture the colours picked show in, the marks in the glow
 * colour and their white-hot core, as PNG data URLs the stage mesh carries (export-figure.mjs `glow`). */
import {decodeDrawingPNGBytes, encodeDrawingPNG} from '../drawing-png.mjs';
import {base64ToBytes} from '../base64.mjs';
import {glowColor, glowMask, glowPicks, glowPictures, glowSize} from './glow.mjs';

/** A picture's straight RGBA pixels at `width` × `height`: a PNG of that size as stored, anything else drawn through a
 * canvas (the browser only), smoothed unless `smooth` is false (to keep its colours as they are). */
export async function texturePixels(src, width, height, {smooth = true} = {}) {
  const png = /^data:image\/png;base64,/i.exec(src);
  if (png) {
    try {
      const decoded = await decodeDrawingPNGBytes(base64ToBytes(src.slice(png[0].length)));
      if (decoded.width === width && decoded.height === height) return decoded.pixels;
    } catch { /* drawn below */ }
  }
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d');
  g.imageSmoothingEnabled = smooth;
  g.drawImage(image, 0, 0, width, height);
  return g.getImageData(0, 0, width, height).data;
}

/** The glow pictures of every texture where a colour picked shows (the model's, glow.mjs), by texture id: {src, core}.
 * Every texture is looked through, a face's eyelids and mouth shapes too; a texture none shows in has none. */
export async function glowImages(model, {decode = texturePixels, encode = encodeDrawingPNG} = {}) {
  const out = {}, color = glowColor(model), picks = glowPicks(model);
  if (!picks.length) return out;
  for (const tex of model.textures ?? []) {
    const [width, height] = glowSize(tex.width, tex.height);
    const mask = glowMask(await decode(tex.src, width, height), width, height, picks);
    if (!mask.some(v => v > 0)) continue;
    const {glow, core} = glowPictures(mask, width, height, color);
    out[tex.id] = {src: await encode(glow, width, height), core: await encode(core, width, height)};
  }
  return out;
}
