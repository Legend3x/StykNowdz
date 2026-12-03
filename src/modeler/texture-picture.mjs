/** Pictures made from a 3D Nowdz model's textures and UVs (docs/BLENDER-LITE.md, "Textures and UVs"), drawn on a canvas:
 * the faces' colours laid out by their UVs (a new texture's start, and what shows through an overlay texture), an overlay
 * texture over its faces' colours as the stage draws it, the UV layout as lines to paint over, and an empty sheet.
 * Browser only (a canvas); the model's data is never changed here. */

const hex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const GREY = [200, 200, 200];

/** A canvas of `width` × `height`. */
export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  return canvas;
}

/** Each face of `targets` ([{mesh, faces, p}], `faces` a set of face indices) filled with its palette colour at its
 * UVs on `g` (a `width` × `height` canvas), its edges grown by a stroke so no gap shows between neighbours. A Mirror U
 * part's mirrored half (`p.mirror && p.mirrorU`) has its own place on the texture and is coloured too. */
export function paintFaceColours(g, width, height, palette, targets) {
  g.lineJoin = 'round'; g.lineWidth = 3 * Math.max(width, height) / 1024;
  for (const {mesh, faces, p} of targets) for (const fi of faces) {
    const f = mesh.faces[fi]; if (!f?.uv) continue;
    g.fillStyle = g.strokeStyle = hex(palette[f.c] ?? palette[0] ?? GREY);
    for (const flip of p?.mirror && p.mirrorU ? [false, true] : [false]) {
      g.beginPath();
      f.uv.forEach(([u, v], i) => { const x = (flip ? 1 - u : u) * width, y = (1 - v) * height; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.closePath(); g.fill(); g.stroke();
    }
  }
}

/** A new texture with the faces' colours baked in at their UVs ({src, width, height}, a square PNG), so a model looks
 * unchanged until it is painted. The rest of the square is the palette's first colour. */
export function bakeColours(palette, targets, size = 1024) {
  const canvas = canvasOf(size, size), g = canvas.getContext('2d');
  g.fillStyle = hex(palette[0] ?? GREY); g.fillRect(0, 0, size, size);
  paintFaceColours(g, size, size, palette, targets);
  return {src: canvas.toDataURL('image/png'), width: size, height: size};
}

/** The sides a texture can be made or resized to (Texture ▾ › Resolution): 1K, 2K and 4K. More pixels keep painted lines
 * sharp when the model is seen close up, at the cost of a bigger file and more memory (a 4K texture is 64 MB to paint). */
export const TEXTURE_SIZES = Object.freeze([1024, 2048, 4096]);
/** The side a new texture gets: the longer side of `shown` (the texture the UV editor shows) when it is one of
 * TEXTURE_SIZES, so new textures follow the one being worked on; 1K otherwise. */
export function newTextureSide(shown) {
  const side = Math.max(shown?.width ?? 0, shown?.height ?? 0);
  return TEXTURE_SIZES.includes(side) ? side : TEXTURE_SIZES[0];
}
/** The size of `tex` ({width, height}) resized so its longer side is `side`, its shape kept. */
export function resizedSize(tex, side) {
  const k = side / Math.max(tex.width, tex.height);
  return {width: Math.max(1, Math.round(tex.width * k)), height: Math.max(1, Math.round(tex.height * k))};
}
/** `tex` ({src, width, height}) redrawn at `resizedSize(tex, side)` with the browser's best smoothing: {src (a PNG, so
 * clear parts stay clear), width, height}. */
export async function resizedTexture(tex, side) {
  const image = new Image();
  image.src = tex.src;
  await image.decode();
  const {width, height} = resizedSize(tex, side), canvas = canvasOf(width, height), g = canvas.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, width, height);
  return {src: canvas.toDataURL('image/png'), width, height};
}

/** An empty, clear texture ({src, width, height}, a square PNG): a sheet to paint marks on, as an overlay. */
export function blankTexture(size = 1024) {
  return {src: canvasOf(size, size).toDataURL('image/png'), width: size, height: size};
}

/** The faces wearing texture `id`, as `paintFaceColours` targets. */
export function facesWearing(model, id) {
  const out = [];
  for (const p of model.parts ?? []) {
    const faces = new Set();
    p.mesh?.faces?.forEach((f, i) => { if (f.t === id && f.uv) faces.add(i); });
    if (faces.size) out.push({mesh: p.mesh, faces, p});
  }
  return out;
}

/** What an overlay texture's picture depends on besides its image: its size, the palette and each wearing face's colour
 * and UVs, as a short key. A picture made for the same key can be shown again. */
export function overlayKey(model, tex) {
  let h = 2166136261;
  const mix = n => { h = Math.imul(h ^ (Math.round(n * 4096) | 0), 16777619); };
  mix(tex.width); mix(tex.height);
  for (const rgb of model.palette ?? []) rgb.forEach(mix);
  for (const {faces, mesh, p} of facesWearing(model, tex.id)) {
    mix(p.id ?? 0); mix(p.mirror && p.mirrorU ? 1 : 0);
    for (const fi of faces) { const f = mesh.faces[fi]; mix(f.c ?? 0); for (const [u, v] of f.uv) { mix(u); mix(v); } }
  }
  return `${tex.src.length}:${(h >>> 0).toString(36)}`;
}

/** An overlay texture as the stage shows it: its faces' colours at their UVs, the picture (`image`, any drawable the size
 * of the texture or scaled to it) over them, its clear and see-through pixels letting them show. A canvas the texture's
 * size. */
export function overlayPicture(model, tex, image) {
  const canvas = canvasOf(tex.width, tex.height), g = canvas.getContext('2d');
  paintFaceColours(g, tex.width, tex.height, model.palette ?? [], facesWearing(model, tex.id));
  g.drawImage(image, 0, 0, tex.width, tex.height);
  return canvas;
}

/** The UV layout of every face wearing a texture, as a PNG data URL the texture's size: thin dark lines with a light
 * edge on a clear background, readable over any colour. Paint texture lays it over the texture; Save UV layout hands it
 * to another painting program. */
export function layoutPicture(model, tex) {
  const canvas = canvasOf(tex.width, tex.height), g = canvas.getContext('2d'), w = Math.max(1, Math.round(Math.max(tex.width, tex.height) / 1024));
  g.lineJoin = 'round';
  const paths = [];
  for (const {mesh, faces, p} of facesWearing(model, tex.id)) for (const fi of faces) {
    const f = mesh.faces[fi];
    paths.push(f.uv.map(([u, v]) => [u * tex.width, (1 - v) * tex.height]));
    if (p.mirror && p.mirrorU) paths.push(f.uv.map(([u, v]) => [(1 - u) * tex.width, (1 - v) * tex.height]));
  }
  for (const [width, colour] of [[w * 3, 'rgba(255,255,255,.55)'], [w, 'rgba(20,20,20,.85)']]) {
    g.lineWidth = width; g.strokeStyle = colour;
    for (const pts of paths) { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke(); }
  }
  return canvas.toDataURL('image/png');
}
