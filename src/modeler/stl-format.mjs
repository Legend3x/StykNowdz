/** STL in and out for 3D Nowdz, for 3D printing and the many sites that share
 * printable models. STL holds triangles only, with no colours, parts or units:
 * an import is one part in the first palette colour, one unit a metre as
 * Blender reads it (a model drawn in millimetres comes in large; scale it in
 * Object mode); an export is every shown part's evaluated surface (mirror and
 * smooth applied) as one binary STL, each face split into triangles.
 */
import {evaluatePart} from './model.mjs';
import {sub, cross, normalize, triangulate, readyImportedParts} from './mesh.mjs';

const fail = why => { throw new Error(`This STL file can't be imported: ${why}.`); };

/** Parse an STL (binary or ASCII) into one part: [{name, mesh}]. */
export function importStl(buffer, {name = 'STL model'} = {}) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = [];
  // Binary: an 80-byte header, the triangle count, then 50 bytes a triangle. Some binary files begin with "solid" too,
  // so a file whose size matches its count is binary whatever its header says.
  const count = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  if (count >= 0 && bytes.length === 84 + count * 50) {
    for (let t = 0; t < count; t++) {
      const at = 84 + t * 50 + 12, corner = k => [0, 1, 2].map(c => view.getFloat32(at + k * 12 + c * 4, true));
      triangles.push([corner(0), corner(1), corner(2)]);
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid/i.test(text)) fail(count >= 0 ? 'it is cut short or damaged' : 'it is not an STL file');
    let corners = [];
    for (const match of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)|endloop/gi)) {
      if (/^endloop$/i.test(match[0])) { if (corners.length === 3) triangles.push(corners); corners = []; continue; }
      corners.push([Number(match[1]), Number(match[2]), Number(match[3])]);
    }
  }
  // Points shared by triangles are one point (STL repeats them on every triangle).
  const verts = [], index = new Map(), faces = [];
  const point = p => { const key = p.join(','); if (!index.has(key)) { index.set(key, verts.length); verts.push(p); } return index.get(key); };
  for (const corners of triangles) {
    if (!corners.flat().every(Number.isFinite)) fail('it has a point that is not a number');
    const v = corners.map(point);
    if (new Set(v).size === 3) faces.push({v, c: 0});
  }
  if (!faces.length) fail('it has no triangles');
  return readyImportedParts([{name, mesh: {verts, faces}}]);
}

/** The model's shown, evaluated parts as one binary STL (ArrayBuffer). */
export function exportStl(model) {
  const triangles = [];
  for (const part of model.parts.filter(p => p.visible !== false && p.mesh.faces.length)) {
    const mesh = evaluatePart(part);
    for (const [a, b, c] of triangulate(mesh)) triangles.push([mesh.verts[a], mesh.verts[b], mesh.verts[c]]);
  }
  if (!triangles.length) throw new Error('There is nothing to export: show at least one part with faces.');
  const out = new ArrayBuffer(84 + triangles.length * 50), view = new DataView(out);
  new Uint8Array(out).set(new TextEncoder().encode('StykNowdz 3D Nowdz STL'.padEnd(80, ' ')));
  view.setUint32(80, triangles.length, true);
  triangles.forEach((corners, t) => {
    const at = 84 + t * 50, n = normalize(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
    [n, ...corners].forEach((p, k) => p.forEach((v, c) => view.setFloat32(at + k * 12 + c * 4, Number.isFinite(v) ? v : 0, true)));
  });
  return out;
}
