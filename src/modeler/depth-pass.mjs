// Per-pixel depth for the 3D Nowdz viewport.
//
// The viewport works out every face's colour on the CPU (lighting, toon
// shadows split along the exact shadow line, outline shells) and used to fill
// the faces back to front on a 2D canvas. Sorting whole faces can't draw
// surfaces that pass through each other (hair through a head, a collar through
// a neck): one face is always entirely in front. This pass draws the same
// coloured triangles with a hardware depth buffer (WebGL, antialiased) onto a
// scratch canvas that the viewport lays over its background, so every pixel
// shows the nearest surface, as Blender's viewport does.
//
// Depth comes in already mapped to 0 (near) … 1 (far) and affine in screen
// space (1 − near/distance in perspective), so plain interpolation is exact.
// Without WebGL (or after a lost context) draw() returns null and the caller
// falls back to sorting faces.
//
// Textured faces (docs/BLENDER-LITE.md, "Textures and UVs") come in batches,
// one per image: the image times the face's lighting colour, so lighting and
// toon shadows fall across textures as across colours. Each vertex also carries
// its distance from the eye (w; 1 in orthographic views), so UVs are
// interpolated with perspective and textures don't warp across large faces;
// depth is unchanged by it. Untextured faces use a white image. Texels below
// half alpha are cut out (hair cards, lace) instead of blended.
//
// Layout view (src/layout/layout-view.mjs) also draws see-through pictures with
// it (its layers' cards): runs marked `blend` come after the rest, in their
// order (back to front), each texel blended by its alpha, behind whatever
// nearer surface was already drawn and hiding nothing.
//
// Its 3D figures are runs with a `matrix`: a batch in the figure's own space, kept on the GPU as long as it is drawn (it
// changes only with the pose), and the matrix that places it in the view, so looking round a scene of a hundred thousand
// faces sends sixteen numbers a figure. The GPU leaves out the faces turned away (`parity`: which way round the ones turned
// toward the viewer go, as styk-eval has it) and cuts off what passes behind the eye.

const VERTEX = `
uniform mat4 place;
uniform float placed;
attribute vec3 position;
attribute vec4 color;
attribute vec4 surface;
varying vec4 tint;
varying vec2 uv;
varying float lift;
void main() { tint = color; uv = surface.xy; lift = surface.w; gl_Position = placed > 0.5 ? place * vec4(position, 1.0) : vec4(position.xy, position.z * 2.0 - 1.0, 1.0) * surface.z; }`;
const FRAGMENT = `
precision mediump float;
uniform sampler2D image;
uniform float blend;
varying vec4 tint;
varying vec2 uv;
varying float lift;
void main() {
  vec4 texel = texture2D(image, vec2(fract(uv.x), 1.0 - fract(uv.y)));
  if (texel.a < 0.5 * (1.0 - blend) || texel.a <= 0.0) discard;
  // A toon rim light brightens a textured face toward white (lift; 0 otherwise).
  vec3 rgb = texel.rgb * tint.rgb;
  // Blended, the texel's own alpha counts too (premultiplied, as the canvas is).
  float a = mix(1.0, texel.a, blend);
  gl_FragColor = vec4(rgb + (vec3(1.0) - rgb) * lift * tint.a, tint.a) * a;
}`;

export function createDepthPass(makeCanvas = () => (typeof document === 'undefined' ? null : document.createElement('canvas'))) {
  // `images`: each picture drawn last time to its GL texture and the textureVersion it was uploaded at.
  // `models`: each batch drawn with a matrix last time to its own buffers.
  let canvas = null, gl = null, program = null, buffers = null, broken = false, white = null, images = new Map(), models = new Map();

  function setup() {
    canvas = makeCanvas();
    gl = canvas?.getContext('webgl', {antialias: true, depth: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false}) ?? null;
    if (!gl) { broken = true; return false; }
    const own = canvas;
    canvas.addEventListener?.('webglcontextlost', event => { event.preventDefault(); if (canvas !== own) return; broken = true; gl = null; });
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    program = vs && fs ? gl.createProgram() : null;
    if (!program) { broken = true; return false; }
    gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { broken = true; return false; }
    buffers = {position: gl.createBuffer(), color: gl.createBuffer(), surface: gl.createBuffer()};
    white = texture(new Uint8Array([255, 255, 255, 255]));
    images = new Map(); models = new Map();
    return true;
  }
  // A GL texture for a 1×1 pixel array or an image.
  function texture(source) {
    const t = gl.createTexture();
    fill(t, source);
    // Any size works in WebGL 1 without mipmaps; repeat is done in the shader.
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  function fill(t, source) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (source instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }
  // An image's texture, uploaded once per image object; one redrawn in place (Paint texture's live picture) says so by
  // raising its `textureVersion`, and is uploaded again into the same texture. Marked as drawn for `sweep`.
  function imageTexture(img) {
    const version = img.textureVersion ?? 0;
    let entry = images.get(img);
    if (!entry) { entry = {texture: texture(img), version}; images.set(img, entry); }
    else if (entry.version !== version) { fill(entry.texture, img); entry.version = version; }
    entry.drawn = true;
    return entry.texture;
  }
  // The textures of pictures not drawn this time are freed: a changed overlay or texture is a new picture, and the GPU
  // memory of the old one (64 MB for a 4K texture) would otherwise stay taken until the page closes.
  function sweep() {
    for (const [img, entry] of images) {
      if (entry.drawn) { entry.drawn = false; continue; }
      gl.deleteTexture(entry.texture); images.delete(img);
    }
    for (const [batch, entry] of models) {
      if (entry.drawn) { entry.drawn = false; continue; }
      for (const buffer of [entry.position, entry.color, entry.surface]) if (buffer) gl.deleteBuffer(buffer);
      models.delete(batch);
    }
  }

  // Binds `batch`'s vertices: from the shared buffers, filled anew, or (`kept`) from buffers of its own, filled once.
  function upload(batch, kept = false) {
    const at = gl.getAttribLocation(program, 'position'), tint = gl.getAttribLocation(program, 'color'), surface = gl.getAttribLocation(program, 'surface');
    let into = buffers, fresh = true;
    if (kept) {
      into = models.get(batch); fresh = !into;
      if (fresh) models.set(batch, into = {position: gl.createBuffer(), color: gl.createBuffer(), surface: batch.surface ? gl.createBuffer() : null});
      into.drawn = true;
    }
    const bind = (buffer, data) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); if (fresh) gl.bufferData(gl.ARRAY_BUFFER, data, kept ? gl.STATIC_DRAW : gl.STREAM_DRAW); };
    bind(into.position, batch.positions);
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
    bind(into.color, batch.colors);
    gl.enableVertexAttribArray(tint); gl.vertexAttribPointer(tint, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    if (batch.surface) {
      bind(into.surface, batch.surface);
      gl.enableVertexAttribArray(surface); gl.vertexAttribPointer(surface, 4, gl.FLOAT, false, 0, 0);
    } else { gl.disableVertexAttribArray(surface); gl.vertexAttrib4f(surface, 0, 0, 1, 0); }
  }

  return {
    /** True once WebGL turned out to be unavailable (callers sort faces instead). */
    get unavailable() { return broken; },
    /** Draw `triangles` and optional `lines` (each {positions: Float32Array xyz,
     * colors: Uint8Array rgba} in clip x/y and 0..1 depth) at `width`×`height`
     * pixels, then each of `textured` ([{image, batch}], batches with `surface`:
     * u, v, w per vertex; image null for plain colour; `first` and `count` draw
     * a run of a batch shared by several entries, uploaded once; `blend`: a
     * see-through picture, drawn after every other run, blended by its texels'
     * alpha behind nearer surfaces and hiding nothing; `matrix` and `parity`: a
     * batch in a space of its own, kept on the GPU while it is drawn, placed by
     * the matrix, only its faces turned toward the viewer). With `xray` there is no
     * depth: the runs are blended in their order (already back to front), as
     * see-through faces. Returns the canvas to lay over the view, or null. */
    draw(width, height, triangles, lines = null, textured = [], {xray = false} = {}) {
      if (broken || (!gl && !setup())) return null;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      if (xray) { gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
      // Fills sit a hair behind their own wire lines.
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      gl.activeTexture(gl.TEXTURE0); gl.uniform1i(gl.getUniformLocation(program, 'image'), 0);
      const placed = gl.getUniformLocation(program, 'placed'), place = gl.getUniformLocation(program, 'place');
      gl.uniform1f(placed, 0);
      gl.bindTexture(gl.TEXTURE_2D, white);
      if (triangles.positions.length) { upload(triangles); gl.drawArrays(gl.TRIANGLES, 0, triangles.positions.length / 3); }
      let uploaded = null;
      const blending = gl.getUniformLocation(program, 'blend');
      gl.uniform1f(blending, 0);
      const runs = textured.some(run => run.blend) ? [...textured.filter(run => !run.blend), ...textured.filter(run => run.blend)] : textured;
      for (const {image, batch, first = 0, count = batch.positions.length / 3, blend = false, matrix = null, parity = 0} of runs) {
        const t = image ? imageTexture(image) : white;
        if (!count) continue;
        if (blend && !xray) { gl.uniform1f(blending, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
        if (batch !== uploaded) { upload(batch, Boolean(matrix)); uploaded = batch; }
        if (matrix) {
          gl.uniform1f(placed, 1); gl.uniformMatrix4fv(place, false, new Float32Array(matrix));
          // Screen y goes down where clip y goes up, so a face that goes round one way there goes the other way here.
          if (parity) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(parity > 0 ? gl.CW : gl.CCW); }
        }
        gl.bindTexture(gl.TEXTURE_2D, t); gl.drawArrays(gl.TRIANGLES, first, count);
        if (matrix) { gl.uniform1f(placed, 0); gl.disable(gl.CULL_FACE); }
      }
      gl.uniform1f(blending, 0);
      if (!xray) { gl.disable(gl.BLEND); gl.depthMask(true); }
      sweep();
      gl.bindTexture(gl.TEXTURE_2D, white);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      if (lines?.positions.length) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        upload(lines); gl.drawArrays(gl.LINES, 0, lines.positions.length / 3);
      }
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
      return canvas;
    },
    /** Frees the GPU: every texture, and the WebGL context itself (a page may hold only a few at once). A later draw
     * starts afresh. */
    release() {
      if (gl) {
        for (const {texture: t} of images.values()) gl.deleteTexture(t);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      images = new Map(); models = new Map(); canvas = null; gl = null; program = null; buffers = null; white = null; broken = false;
    },
  };
}

/** Growable buffers of coloured vertices for one draw. With `textured`, each
 * vertex also takes its UV and eye distance w (push(..., u, v, w)). */
export function vertexBatch({textured = false} = {}) {
  let positions = new Float32Array(3 * 4096), colors = new Uint8Array(4 * 4096), surface = textured ? new Float32Array(4 * 4096) : null, n = 0;
  const grow = () => {
    const p = new Float32Array(positions.length * 2), c = new Uint8Array(colors.length * 2); p.set(positions); c.set(colors); positions = p; colors = c;
    if (surface) { const s = new Float32Array(surface.length * 2); s.set(surface); surface = s; }
  };
  return {
    push(x, y, d, [r, g, b], a = 255, u = 0, v = 0, w = 1, lift = 0) {
      if ((n + 1) * 3 > positions.length) grow();
      positions[n * 3] = x; positions[n * 3 + 1] = y; positions[n * 3 + 2] = d;
      // Premultiplied, as the canvas is.
      colors[n * 4] = r * a / 255; colors[n * 4 + 1] = g * a / 255; colors[n * 4 + 2] = b * a / 255; colors[n * 4 + 3] = a;
      if (surface) { surface[n * 4] = u; surface[n * 4 + 1] = v; surface[n * 4 + 2] = w; surface[n * 4 + 3] = lift; }
      n++;
    },
    get count() { return n; },
    done() { return {positions: positions.subarray(0, n * 3), colors: colors.subarray(0, n * 4), ...(surface ? {surface: surface.subarray(0, n * 4)} : {})}; },
  };
}
