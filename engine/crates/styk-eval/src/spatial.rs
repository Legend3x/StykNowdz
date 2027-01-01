//! 3D: perspective, one-sided surfaces, figure meshes and attached movieclip
//! meshes (docs/engine/spatial.md). The JavaScript editor is the oracle:
//! `src/spatial-projection.mjs`, `src/pivot/surfaces.mjs`, `src/spatial-mesh.mjs`
//! and `src/movieclip-mesh.mjs`, followed operation for operation.
//!
//! Evaluated positions and depths are rounded to single precision exactly where
//! the editor stores them in `Float32Array`s, and trigonometry is V8's
//! (`styk-math`): whether an edge-on face is culled is decided by a relative
//! tolerance of 2e-7, so the engine must not differ in the last bits.

use std::collections::BTreeMap;
use std::sync::Arc;

use styk_doc::Value;
use styk_doc::fast::FastMap;
use styk_math::{atan2, cos, sin};

use crate::doc::{Object, SpatialCamera, SpatialPose, SpatialShape, Surface};
use crate::recast::Cut;
use crate::rig::{spatial_point, view_interpolation, SpatialFrame};

/// The nearest a perspective divisor gets (`NEAR`).
pub const NEAR: f64 = 0.05;
/// How many textures a mesh can hold (StykNowdz: 64, for a face built from layers with brows; `MESH_TEXTURES` in
/// src/spatial-mesh.mjs, `TEXTURE_LIMIT` in src/modeler/uv.mjs).
pub const MESH_TEXTURES: usize = 64;
const EPS: f64 = 1e-9;

/// `Math.max(a, b)`: NaN when either is.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) }
}

/// `Math.sign(v)`.
fn js_sign(v: f64) -> f64 {
    if v.is_nan() || v == 0.0 { v } else { v.signum() }
}

/// The perspective of one pose (`projection(object, root)`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub root: [f64; 2],
    pub k: f64,
    pub scale: f64,
    /// StykNowdz: added to every depth before perspective, for a 3D Nowdz model whose root the scene camera has gone past
    /// ([`crate::parallax::Parallax::lifts`]); 0 for any other pose.
    pub lift: f64,
    /// The nearest a perspective divisor gets: [`NEAR`], or less for a model seen through the scene camera, so what is
    /// near that camera shows however far off the model's root is ([`crate::scene::SceneView::camera`]).
    pub nearest: f64,
}

impl Camera {
    /// `projection(object, root)`: none without strength or scale.
    pub fn of(object: &Object, root: [f64; 2]) -> Option<Camera> {
        let c = object.spatial.as_ref()?.camera?;
        let falsy = |v: f64| v == 0.0 || v.is_nan();
        if falsy(c.strength) || falsy(object.scale) {
            return None;
        }
        Some(Camera { root: [c.center[0].unwrap_or(root[0]), c.center[1].unwrap_or(root[1])], k: c.strength / (c.distance * object.scale.abs()), scale: object.scale.abs(), lift: 0.0, nearest: NEAR })
    }

    /// The divisor of a point at depth `z`.
    pub fn divisor(&self, z: f64) -> f64 {
        js_max(self.nearest, 1.0 - self.k * (z + self.lift))
    }

    /// The perspective depth of a point at depth `z`, its divisor `q`.
    fn depth(&self, z: f64, q: f64) -> f64 {
        (z + self.lift) / q
    }

    /// `unprojectSpatial(p, depth, object, root)` with this camera: the scene point at
    /// `depth` that projects to `p`.
    pub fn unproject(&self, p: [f64; 2], depth: f64) -> [f64; 2] {
        let d = self.divisor(depth);
        [self.root[0] + (p[0] - self.root[0]) * d, self.root[1] + (p[1] - self.root[1]) * d]
    }

    /// `projectSpatial(p, camera)`.
    pub fn project(&self, p: [f64; 3]) -> [f64; 2] {
        let d = self.divisor(p[2]);
        [self.root[0] + (p[0] - self.root[0]) / d, self.root[1] + (p[1] - self.root[1]) / d]
    }

    /// The depth beyond which a point is behind the near plane.
    fn near(&self) -> f64 {
        (1.0 - self.nearest) / self.k - self.lift
    }
}

/// `interpolateSpatialPose(a, b, t)`: the pose between two keys. Always has a
/// camera; a centre a key does not set is that key's root.
pub fn interpolate_pose(a: &Object, b: &Object, t: f64) -> SpatialPose {
    let lerp = |x: f64, y: f64, min: f64, max: f64| js_max(min, {
        let v = x + (y - x) * t;
        if v.is_nan() { v } else { v.min(max) }
    });
    let camera = |o: &Object| {
        let c = o.spatial.as_ref().and_then(|s| s.camera);
        (c.map_or(0.0, |c| c.strength), c.map_or(600.0, |c| c.distance), c.and_then(|c| c.center[0]).unwrap_or(o.root[0]), c.and_then(|c| c.center[1]).unwrap_or(o.root[1]))
    };
    let (ca, cb) = (camera(a), camera(b));
    let shapes = |o: &Object| o.spatial.as_ref().and_then(|s| s.shape.clone()).unwrap_or_default();
    let (sa, sb) = (shapes(a), shapes(b));
    let rest = SpatialShape { width: 1.0, taper: 0.0 };
    let mut shape = BTreeMap::new();
    for id in sa.keys().chain(sb.keys()) {
        let (x, y) = (sa.get(id).copied().unwrap_or(rest), sb.get(id).copied().unwrap_or(rest));
        shape.insert(*id, SpatialShape { width: lerp(x.width, y.width, 0.1, 5.0), taper: lerp(x.taper, y.taper, -0.9, 3.0) });
    }
    SpatialPose {
        camera: Some(SpatialCamera {
            strength: lerp(ca.0, cb.0, 0.0, 1.0),
            distance: lerp(ca.1, cb.1, 10.0, 100000.0),
            center: [Some(lerp(ca.2, cb.2, -1e7, 1e7)), Some(lerp(ca.3, cb.3, -1e7, 1e7))],
        }),
        shape: (!shape.is_empty()).then_some(shape),
    }
}

/// `_stykSpatial` of a pose.
pub fn parse_pose(v: &Value) -> Option<SpatialPose> {
    if !v.is_object() {
        return None;
    }
    let num = |v: &Value, k: &str| v.get(k).and_then(Value::as_f64);
    let camera = v.get("camera").filter(|c| c.is_object()).map(|c| SpatialCamera {
        strength: num(c, "strength").unwrap_or(0.0),
        distance: num(c, "distance").unwrap_or(600.0),
        center: [num(c, "centerX"), num(c, "centerY")],
    });
    let shape = match v.get("shape") {
        Some(Value::Obj(map)) => {
            Some(map.iter().filter_map(|(id, s)| Some((id.parse::<u32>().ok()?, SpatialShape { width: num(s, "width").unwrap_or(1.0), taper: num(s, "taper").unwrap_or(0.0) }))).collect::<BTreeMap<_, _>>())
        }
        _ => None,
    };
    Some(SpatialPose { camera, shape })
}

/// `_stykSurface` of a polygon.
pub fn parse_surface(v: &Value) -> Option<Surface> {
    let basis = v.get("basis")?.numbers()?;
    if basis.len() != 3 {
        return None;
    }
    Some(Surface {
        basis: [basis[0] as u32, basis[1] as u32, basis[2] as u32],
        back: v.get("side").and_then(Value::as_str) == Some("back"),
        flipped: v.get("flipped") == Some(&Value::Bool(true)),
        depth: v.get("depth").and_then(Value::numbers).map(|d| d.into_iter().map(|id| id as u32).collect()).unwrap_or_default(),
        depth_test: v.get("depthTest") == Some(&Value::Bool(true)),
    })
}

// ------------------------------------------------------------ surfaces

/// What geometry knows about a joint of a spatial figure, beyond its position.
#[derive(Clone, Copy, Debug, Default)]
pub struct JointDepth {
    /// `depthOffset`: the joint's depth along the surface reference X, from the root.
    pub offset: Option<[f64; 2]>,
    /// `rawPoint`: the joint before perspective.
    pub raw: Option<[f64; 3]>,
}

/// One evaluated surface (`surfaceEvaluation(poly, points, projected)`).
pub struct SurfaceResult {
    pub culled: bool,
    pub z: f64,
    /// One depth per point of a depth-tested face.
    pub depth_values: Option<Vec<f64>>,
}

/// `projectSpatialFace(points, camera)`: a depth-tested face clipped against the
/// near plane before projection. `None` when the pose has no perspective or a
/// point has no depth; `Ok(depths)` keeps the points; `Err` replaces them.
#[allow(clippy::type_complexity)]
pub fn project_face(points: &[[f64; 2]], raws: &[Option<[f64; 3]>], camera: Option<&Camera>) -> Option<Result<Vec<f64>, (Vec<[f64; 2]>, Vec<f64>)>> {
    let camera = camera?;
    if points.is_empty() || raws.iter().any(Option::is_none) {
        return None;
    }
    let raw: Vec<[f64; 3]> = raws.iter().map(|r| r.unwrap()).collect();
    let near = camera.near();
    if !raw.iter().any(|p| p[2] > near) {
        return Some(Ok(raw.iter().map(|p| camera.depth(p[2], 1.0 - camera.k * (p[2] + camera.lift)) / camera.scale).collect()));
    }
    let mut clipped: Vec<[f64; 3]> = Vec::with_capacity(raw.len() + 1);
    for i in 0..raw.len() {
        let (a, b) = (raw[i], raw[(i + 1) % raw.len()]);
        let (inside, next) = (a[2] <= near, b[2] <= near);
        if inside {
            clipped.push(a);
        }
        if inside != next {
            let t = (near - a[2]) / (b[2] - a[2]);
            clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near]);
        }
    }
    let projected = clipped.iter().map(|p| camera.project(*p)).collect();
    let depths = clipped.iter().map(|p| camera.depth(p[2], camera.divisor(p[2])) / camera.scale).collect();
    Some(Err((projected, depths)))
}

/// `surfaceCulled(poly, points, joints, parity)`: the face looks away, or is edge-on.
fn surface_culled(surface: &Surface, points: &[[f64; 2]], parity: f64) -> bool {
    if points.len() < 3 {
        return true;
    }
    let p = points[0];
    let (mut area, mut extent) = (0.0f64, 0.0f64);
    for i in 1..points.len() {
        let (x, y) = (points[i][0] - p[0], points[i][1] - p[1]);
        extent = js_max(extent, x * x + y * y);
        if i + 1 < points.len() {
            area += x * (points[i + 1][1] - p[1]) - y * (points[i + 1][0] - p[0]);
        }
    }
    let facing = if surface.back { -1.0 } else { 1.0 } * if surface.flipped { -1.0 } else { 1.0 };
    area * js_sign(parity) * facing <= extent * 2e-7
}

/// `createSurfaceEvaluation(joints)` for one face. `joint` answers a handle's
/// position, `depth` what else is known about it; handle 0 is the root.
pub fn evaluate_surface(
    surface: &Surface,
    base: f64,
    points: &[[f64; 2]],
    projected: Option<Vec<f64>>,
    root: [f64; 2],
    joint: &dyn Fn(u32) -> Option<[f64; 2]>,
    depth: &dyn Fn(u32) -> JointDepth,
) -> SurfaceResult {
    let (Some(o), Some(x), Some(y)) = (joint(surface.basis[0]), joint(surface.basis[1]), joint(surface.basis[2])) else {
        return SurfaceResult { culled: true, z: base, depth_values: None };
    };
    let (dx, dy) = (x[0] - o[0], x[1] - o[1]);
    let den = dx * dx + dy * dy;
    let parity = dx * (y[1] - o[1]) - dy * (y[0] - o[0]);
    if let Some(mut values) = projected {
        let mut sum = 0.0;
        for v in values.iter_mut() {
            sum += *v;
            *v += base;
        }
        let count = if values.is_empty() { 1.0 } else { values.len() as f64 };
        return SurfaceResult { culled: surface_culled(surface, points, parity), z: base + sum / count, depth_values: Some(values) };
    }
    let mut sum = 0.0;
    let mut values = surface.depth_test.then(|| Vec::with_capacity(surface.depth.len()));
    for &id in &surface.depth {
        let value = match joint(id) {
            None => 0.0,
            Some(_) if den < 1e-16 => 0.0,
            Some(p) => match depth(id).offset {
                Some(offset) => ((root[0] + offset[0] - o[0]) * dx + (root[1] + offset[1] - o[1]) * dy) / den,
                None => ((p[0] - o[0]) * dx + (p[1] - o[1]) * dy) / den,
            },
        };
        sum += value;
        if let Some(values) = &mut values {
            values.push(base + value);
        }
    }
    let z = base + if surface.depth.is_empty() { 0.0 } else { sum / surface.depth.len() as f64 };
    SurfaceResult { culled: surface_culled(surface, points, parity), z, depth_values: values }
}

// ------------------------------------------------------------ evaluated meshes

/// An evaluated mesh: the visible faces of one pose, with depth
/// (`evaluateSpatialMeshSteps` and `buildMovieclipMeshSteps` return this record).
#[derive(Clone, Debug, Default)]
pub struct MeshGeometry {
    /// Screen x and y per vertex (the mesh's own, then those a near clip added).
    pub positions: Vec<f32>,
    /// Depth per vertex: larger is nearer.
    pub depth: Vec<f32>,
    /// Three vertex indices per visible face, in the order they are drawn:
    /// definition order within each painter-order bucket ([`MeshGeometry::split`]).
    pub triangles: Vec<u32>,
    /// Palette index per visible face.
    pub materials: Vec<u16>,
    /// Painter depth per visible face.
    pub z: Vec<f32>,
    /// The palette as this pose draws it (the object's colour override applied).
    pub colors: Vec<[u8; 3]>,
    /// Bounds of the visible faces (x0, y0, x1, y1), if any face is visible.
    pub bounds: Option<[f32; 4]>,
    pub z_min: f32,
    pub z_max: f32,
    /// A textured mesh's (StykNowdz): each visible face's corner texture coordinates (six numbers, v up), the picture it
    /// shows (an index into the document's images, or [`NO_IMAGE`] for its colour), and each vertex's perspective divisor
    /// (1 without a camera). Empty for a mesh without textures.
    pub uvs: Vec<f32>,
    pub images: Vec<u32>,
    /// Those of [`MeshGeometry::images`] that are overlays (StykNowdz texture `overlay`): a texel shows over the face's
    /// colour by its opacity instead of cutting the face out under half opacity (styk-draw `F_TEXTURE` mode 2).
    pub overlays: Vec<u32>,
    /// A toon mesh's (StykNowdz): the first shadow colour (faces at or past it are in shadow) and the shadow number
    /// that darkens a textured face in shadow as the shadow of white (styk-draw `toon_shade`: the strength, or the
    /// shadow colour picked, [`ToonPlan::shade_number`]).
    pub shadow: Option<(u16, f32)>,
    /// A toon mesh's further tones (StykNowdz, [`crate::toon`]: deep shadow, rim light, shine, soft edge): each tone,
    /// where its colours start (as many as the palette's, the shadow's first colour), and its shadow number for
    /// textured faces.
    pub tones: Vec<(crate::toon::Tone, u16, f32)>,
    /// A 2D face (StykNowdz): the document image it is painted on and its drawings for this pose.
    pub face: Option<Arc<crate::face::FaceDraw>>,
    /// Glowing marks (StykNowdz): what glows on this pose and how much, drawn over the faces that show each texture.
    pub glow: Option<Arc<crate::glow::GlowDraw>>,
    /// Cloth (StykNowdz): where this pose's skin puts the cloth, which the ticks after it read ([`crate::cloth`]).
    pub cloth: Option<Arc<crate::cloth::ClothTick>>,
    pub w: Vec<f32>,
    /// StykNowdz, Layout view ([`MeshContext::keep_points`]): each of the mesh's own vertices posed in stage space before
    /// any perspective (x, y on the stage, y down; its depth toward the viewer, in stage units, scaled as x and y are).
    /// Empty unless asked for.
    pub points: Vec<f32>,
    /// With [`MeshGeometry::points`], a toon mesh's lightness at each of them past its lit/shadow cut-off (lit at 0 or
    /// more, as [`crate::toon::Lightness`] has it). Empty without toon shading.
    pub lightness: Vec<f32>,
    /// With [`MeshGeometry::points`], which way round the pose's faces look at the viewer: a face is turned toward it
    /// when its corners, seen with y down, turn this way (1 clockwise, -1 the other way; 0 hides every face).
    pub parity: f32,
    /// StykNowdz: a 3D Nowdz model's depths in the measure it shares with the other models on its layer
    /// ([`crate::scene`]); `None` for a mesh drawn in a depth run of its own.
    pub scene: Option<crate::scene::SceneDepth>,
    /// StykNowdz, shadows across models: what this model brings to the shadows its layer's models cast on each other, in
    /// their shared world ([`MeshContext::shadows`]). `None` for a mesh that shares no shadows.
    pub shares: Option<Arc<crate::scene::ShadowShare>>,
    /// With [`MeshGeometry::shares`], the pose its faces were made from, for the build to keep ([`Posed`]); not part of the scene.
    pub posed: Option<Arc<Posed>>,
    /// How shadows cut its faces, for the build to keep ([`MeshContext::remember`]); not part of the scene.
    pub cuts: Option<Arc<crate::recast::Cuts>>,
}

/// [`MeshGeometry::images`] of a face drawn in its colour.
pub const NO_IMAGE: u32 = u32::MAX;

/// One painter-order drawable of a mesh (`spatialMeshDrawables`): faces
/// `faces.0..faces.1` of [`MeshGeometry::triangles`], drawn at `z`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MeshDrawable {
    pub index: u32,
    pub faces: (u32, u32),
    pub z: f64,
}

impl MeshGeometry {
    pub fn count(&self) -> usize {
        self.materials.len()
    }

    /// `spatialMeshDrawables(mesh, owner, others)`: the other visible primitives
    /// of the figure split the faces where per-face painter order would place
    /// them; a face tied with a level goes below it. Faces are regrouped by
    /// bucket, keeping their order within each.
    pub fn split(&mut self, others: &[f64]) -> Vec<MeshDrawable> {
        let count = self.count();
        if count == 0 {
            return Vec::new();
        }
        let mut levels: Vec<f64> = others.iter().copied().filter(|v| v.is_finite()).collect();
        levels.sort_by(|a, b| a.total_cmp(b));
        levels.dedup();
        if levels.is_empty() || (self.z_max as f64) < levels[0] {
            let z = if levels.is_empty() { self.z_min as f64 } else { levels[0] };
            return vec![MeshDrawable { index: 0, faces: (0, count as u32), z }];
        }
        let bucket: Vec<u32> = self.z.iter().map(|&value| levels.partition_point(|&level| level < value as f64) as u32).collect();
        let mut sizes = vec![0u32; levels.len() + 1];
        for &b in &bucket {
            sizes[b as usize] += 1;
        }
        let mut starts = vec![0u32; levels.len() + 2];
        for k in 0..=levels.len() {
            starts[k + 1] = starts[k] + sizes[k];
        }
        let mut next = starts.clone();
        let mut triangles = vec![0u32; count * 3];
        let mut materials = vec![0u16; count];
        let mut z = vec![0f32; count];
        let textured = !self.images.is_empty();
        let (mut uvs, mut images) = if textured { (vec![0f32; count * 6], vec![NO_IMAGE; count]) } else { (Vec::new(), Vec::new()) };
        for t in 0..count {
            let at = next[bucket[t] as usize] as usize;
            next[bucket[t] as usize] += 1;
            triangles[at * 3..at * 3 + 3].copy_from_slice(&self.triangles[t * 3..t * 3 + 3]);
            materials[at] = self.materials[t];
            z[at] = self.z[t];
            if textured {
                uvs[at * 6..at * 6 + 6].copy_from_slice(&self.uvs[t * 6..t * 6 + 6]);
                images[at] = self.images[t];
            }
        }
        self.triangles = triangles;
        self.materials = materials;
        self.z = z;
        if textured {
            self.uvs = uvs;
            self.images = images;
        }
        (0..=levels.len())
            .filter(|&k| sizes[k] > 0)
            .map(|k| MeshDrawable { index: k as u32, faces: (starts[k], starts[k + 1]), z: if k < levels.len() { levels[k] } else { self.z_max as f64 } })
            .collect()
    }
}

impl MeshGeometry {
    /// Where a further toon tone's colours start and its shadow number for textured faces ([`MeshGeometry::tones`]).
    pub fn tone(&self, tone: crate::toon::Tone) -> Option<(u16, f32)> {
        self.tones.iter().find(|(t, _, _)| *t == tone).map(|&(_, at, number)| (at, number))
    }
}

/// An ink line (StykNowdz Mark Ink Line): an edge's two points, its colour, its half width (figure units), and the one
/// or two triangles beside it (`u32::MAX` for none), one of which must show for the line to.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InkLine {
    pub a: u32,
    pub b: u32,
    pub color: u16,
    pub half: f32,
    pub faces: [u32; 2],
}

impl InkLine {
    /// From `ink`: `[a, b, colour, half width]` per line (checked where the figure is loaded); a line on no triangle's
    /// edge is dropped.
    fn compile(ink: &[f64], indices: &[u32], vertices: usize, colors: usize) -> Vec<InkLine> {
        let mut beside: std::collections::HashMap<(u32, u32), [u32; 2]> = std::collections::HashMap::new();
        for (t, tri) in indices.chunks(3).enumerate() {
            for k in 0..3 {
                let (p, q) = (tri[k], tri[(k + 1) % 3]);
                let entry = beside.entry((p.min(q), p.max(q))).or_insert([u32::MAX; 2]);
                if entry[0] == u32::MAX {
                    entry[0] = t as u32;
                } else if entry[1] == u32::MAX {
                    entry[1] = t as u32;
                }
            }
        }
        ink.chunks_exact(4)
            .filter_map(|l| {
                let (a, b, color, half) = (l[0], l[1], l[2], l[3]);
                let whole = |v: f64, below: usize| v.fract() == 0.0 && v >= 0.0 && (v as usize) < below;
                if !whole(a, vertices) || !whole(b, vertices) || a == b || !whole(color, colors) || !(half > 0.0 && half.is_finite()) {
                    return None;
                }
                let (a, b) = (a as u32, b as u32);
                let faces = *beside.get(&(a.min(b), a.max(b)))?;
                Some(InkLine { a, b, color: color as u16, half: half as f32, faces })
            })
            .collect()
    }
}

/// Collects visible faces and the bounds and depth range of their vertices.
pub(crate) struct Faces {
    pub(crate) positions: Vec<f32>,
    pub(crate) depth: Vec<f32>,
    triangles: Vec<u32>,
    materials: Vec<u16>,
    z: Vec<f32>,
    bounds: [f32; 4],
    range: [f32; 2],
    /// A textured mesh's per-face texture coordinates and pictures, and per-vertex perspective divisors
    /// ([`MeshGeometry::uvs`]); `None` without textures.
    texture: Option<(Vec<f32>, Vec<u32>, Vec<f32>)>,
}

impl Faces {
    pub(crate) fn new(positions: Vec<f32>, depth: Vec<f32>, triangles: usize) -> Faces {
        Faces {
            positions,
            depth,
            triangles: Vec::with_capacity(triangles * 3),
            materials: Vec::with_capacity(triangles),
            z: Vec::with_capacity(triangles),
            bounds: [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY],
            range: [f32::INFINITY, f32::NEG_INFINITY],
            texture: None,
        }
    }

    /// Faces of a textured mesh, its vertices' perspective divisors `w`.
    fn textured(mut self, w: Vec<f32>, triangles: usize) -> Faces {
        self.texture = Some((Vec::with_capacity(triangles * 6), Vec::with_capacity(triangles), w));
        self
    }

    /// The texture coordinates and picture of the face just pushed (ignored without textures).
    fn texture(&mut self, uv: [f32; 6], image: u32) {
        if let Some((uvs, images, _)) = self.texture.as_mut() {
            uvs.extend_from_slice(&uv);
            images.push(image);
        }
    }

    fn include(&mut self, v: usize) {
        let (x, y, d) = (self.positions[v * 2], self.positions[v * 2 + 1], self.depth[v]);
        if x < self.bounds[0] {
            self.bounds[0] = x;
        }
        if x > self.bounds[2] {
            self.bounds[2] = x;
        }
        if y < self.bounds[1] {
            self.bounds[1] = y;
        }
        if y > self.bounds[3] {
            self.bounds[3] = y;
        }
        if d < self.range[0] {
            self.range[0] = d;
        }
        if d > self.range[1] {
            self.range[1] = d;
        }
    }

    fn push(&mut self, a: u32, b: u32, c: u32, material: u16, z: f64) {
        self.triangles.extend_from_slice(&[a, b, c]);
        self.materials.push(material);
        self.z.push(z as f32);
    }

    /// How many triangles it holds.
    pub(crate) fn count(&self) -> usize {
        self.materials.len()
    }

    /// Adds triangles of `mesh`, whose points these begin with ([`crate::recast::Copying`]).
    pub(crate) fn copy(&mut self, mesh: &MeshGeometry, range: std::ops::Range<usize>) {
        self.triangles.extend_from_slice(&mesh.triangles[range.start * 3..range.end * 3]);
        self.materials.extend_from_slice(&mesh.materials[range.clone()]);
        self.z.extend_from_slice(&mesh.z[range.clone()]);
        if let Some((uvs, images, _)) = self.texture.as_mut() {
            uvs.extend_from_slice(&mesh.uvs[range.start * 6..range.end * 6]);
            images.extend_from_slice(&mesh.images[range]);
        }
    }

    /// It spans what `mesh` does.
    pub(crate) fn spans(&mut self, mesh: &MeshGeometry) {
        self.bounds = mesh.bounds.unwrap_or(self.bounds);
        self.range = [mesh.z_min, mesh.z_max];
    }

    /// A vertex's perspective divisor (1 for an untextured mesh).
    pub(crate) fn divisor(&self, v: usize) -> f64 {
        self.texture.as_ref().and_then(|(_, _, w)| w.get(v)).map_or(1.0, |&w| w as f64)
    }

    /// Adds a projected vertex a near clip produced, its perspective divisor `w`.
    pub(crate) fn vertex(&mut self, x: f64, y: f64, d: f64, w: f64) -> u32 {
        self.positions.push(x as f32);
        self.positions.push(y as f32);
        self.depth.push(d as f32);
        if let Some((_, _, divisors)) = self.texture.as_mut() {
            divisors.push(w as f32);
        }
        let at = self.depth.len() - 1;
        self.include(at);
        at as u32
    }

    fn finish(self, colors: Vec<[u8; 3]>) -> MeshGeometry {
        let visible = !self.materials.is_empty() && self.bounds[0] <= self.bounds[2];
        let (uvs, images, w) = self.texture.unwrap_or_default();
        MeshGeometry {
            uvs,
            images,
            w,
            positions: self.positions,
            depth: self.depth,
            triangles: self.triangles,
            materials: self.materials,
            z: self.z,
            colors,
            shadow: None,
            tones: Vec::new(),
            overlays: Vec::new(),
            face: None,
            glow: None,
            cloth: None,
            points: Vec::new(),
            lightness: Vec::new(),
            parity: 0.0,
            scene: None,
            shares: None,
            posed: None,
            cuts: None,
            bounds: visible.then_some(self.bounds),
            z_min: self.range[0],
            z_max: self.range[1],
        }
    }
}

/// A triangle crossing the near plane, clipped before projection: its corners
/// (X, Y, Z before perspective) in order.
fn clip_near(raw: &[f64], [a, b, c]: [usize; 3], near: f64) -> Vec<[f64; 3]> {
    let mut clipped = Vec::with_capacity(4);
    for (p, q) in [(a, b), (b, c), (c, a)] {
        let (pz, qz) = (raw[p * 3 + 2], raw[q * 3 + 2]);
        let (inside, next) = (pz <= near, qz <= near);
        if inside {
            clipped.push([raw[p * 3], raw[p * 3 + 1], pz]);
        }
        if inside != next {
            let s = (near - pz) / (qz - pz);
            clipped.push([raw[p * 3] + (raw[q * 3] - raw[p * 3]) * s, raw[p * 3 + 1] + (raw[q * 3 + 1] - raw[p * 3 + 1]) * s, near]);
        }
    }
    clipped
}

/// [`clip_near`] with each corner's texture coordinates `uv` (corners a, b, c): those of the clipped polygon's corners,
/// blended along the edges a cut lies on.
fn clip_near_uv(raw: &[f64], [a, b, c]: [usize; 3], uv: [[f64; 2]; 3], near: f64) -> Vec<[f64; 2]> {
    let mut clipped = Vec::with_capacity(4);
    let corner = |v: usize| if v == a { uv[0] } else if v == b { uv[1] } else { uv[2] };
    for (p, q) in [(a, b), (b, c), (c, a)] {
        let (pz, qz) = (raw[p * 3 + 2], raw[q * 3 + 2]);
        let (inside, next) = (pz <= near, qz <= near);
        if inside {
            clipped.push(corner(p));
        }
        if inside != next {
            let s = (near - pz) / (qz - pz);
            let (from, to) = (corner(p), corner(q));
            clipped.push([from[0] + (to[0] - from[0]) * s, from[1] + (to[1] - from[1]) * s]);
        }
    }
    clipped
}

// ------------------------------------------------------------ figure meshes

/// Whether a figure's swap sets change at keys instead of tweening (StykNowdz): those of a model 3D Nowdz made, which keeps
/// its source in `_styk.modelSource`. Other pose choices (expressions drawn as segments) grow and shrink between keys.
pub fn swaps_snap(styk: &Value) -> bool {
    styk.get("modelSource").is_some_and(|source| !matches!(source, Value::Null))
}

/// A figure's mesh (`_styk.spatialMesh`) compiled against its joints
/// (`spatialMeshPlan`): vertex slots hold bone ordinals, `bones[ordinal]` is
/// the segment index.
#[derive(Clone, Debug, Default)]
pub struct MeshPlan {
    pub vertices: usize,
    pub triangles: usize,
    /// Bind-space x, y, z per vertex.
    pub positions: Vec<f64>,
    /// Four slots per vertex: a bone ordinal, packed to the front.
    pub slots: Vec<u32>,
    pub weights: Vec<f64>,
    /// Bones bound per vertex (1 to 4).
    pub counts: Vec<u8>,
    pub bones: Vec<u32>,
    pub indices: Vec<u32>,
    pub materials: Vec<u16>,
    /// The definition's palette.
    pub palette: Vec<[u8; 3]>,
    /// Origin, X and Y reference joints (handle ids).
    pub basis: [u32; 3],
    /// `z`: the depth-order offset of every face.
    pub base: f64,
    /// 0, 4 or 8 view targets per view-corrected vertex.
    pub views: usize,
    /// Per vertex: its row in `view_points`, or `u32::MAX`.
    pub view_slot: Vec<u32>,
    pub view_points: Vec<f64>,
    /// A textured mesh's (StykNowdz, `textures`, `uvs`, `textureIndex`): each triangle corner's texture coordinates (six
    /// numbers, v up) and each triangle's texture slot (-1 for its colour). Empty for a mesh without a textured triangle.
    pub uvs: Vec<f32>,
    pub texture_slots: Vec<i16>,
    /// The document image each texture slot shows ([`NO_IMAGE`] for one that is no picture), set where the document is
    /// loaded ([`crate::load`]).
    pub texture_images: Vec<u32>,
    /// Which texture slots are overlays (StykNowdz texture `overlay: true`), set with [`MeshPlan::texture_images`].
    pub texture_overlays: Vec<bool>,
    /// `skinning: 'linear'` (StykNowdz, Preserve Volume off): points between bones average where each bone puts them.
    pub linear: bool,
    /// Toon (cel) shading (StykNowdz `toon`): faces turned from a view-space light take their colour's shadow.
    pub toon: Option<ToonPlan>,
    /// Custom shading normals (StykNowdz `normals`, toon meshes only): a unit normal per vertex in figure space, and
    /// whether the vertex has one (otherwise its faces' smooth normal shades it).
    pub normals: Option<(Vec<f64>, Vec<bool>)>,
    /// A 2D face painted on one of the mesh's textures (StykNowdz `face`; [`crate::face`]), set where the document is
    /// loaded with its drawings as document images.
    pub face: Option<Arc<crate::face::FacePlan>>,
    /// Glowing marks (StykNowdz `glow`; [`crate::glow`]), set where the document is loaded with their pictures as
    /// document images.
    pub glow: Option<Arc<crate::glow::GlowPlan>>,
    /// Billowing surfaces (StykNowdz `billow`; [`crate::billow`]): per vertex its churn, lump size and speed.
    pub billow: Option<Arc<[f32]>>,
    /// Ink lines (StykNowdz `ink`, Mark Ink Line): edges drawn as lines on the surface where a face beside them shows.
    pub ink: Vec<InkLine>,
    /// Puffs (StykNowdz `puffs`; [`crate::puffs`]): the parts that shed them and their blobs.
    pub puffs: Vec<crate::puffs::PuffPlan>,
    /// Cloth (StykNowdz `cloth`; [`crate::cloth`]).
    pub cloth: Option<Arc<crate::cloth::ClothPlan>>,
    /// StykNowdz: the model's parts (`groups`), and how their hair and capes move in an effect ([`crate::surge`]).
    pub parts: Vec<crate::surge::Part>,
    pub surges: crate::surge::Plans,
    /// StykNowdz: swaying bones that stay out of the body ([`crate::hair`]).
    pub hair: Option<Arc<crate::hair::HairPlan>>,
    /// Bendy bones (StykNowdz segment `_stykBendy`; [`crate::bendy`]), set where the document is loaded.
    pub bendy: Vec<crate::bendy::BendyBone>,
    /// StykNowdz: a model 3D Nowdz made (its figure keeps its source, `_styk.modelSource`, or is a prop let go of one,
    /// `_styk.looseProp`; [`crate::scene::made_in_3d_nowdz`]), seen through the scene
    /// camera on the stage and sharing depth with the other models on its layer ([`crate::scene`]). Set where the
    /// document is loaded.
    pub scene: bool,
}

pub use crate::toon::{rim_color, shadow_color, ToonPlan, RIM_LIFT};

/// `customNormals`: the unit custom normals of a toon mesh, or none when it has none (zero entries are skipped).
fn custom_normals(mesh: &Value, vertices: usize) -> Option<(Vec<f64>, Vec<bool>)> {
    let normals = mesh.get("normals")?.numbers()?;
    if normals.len() != vertices * 3 {
        return None;
    }
    let (mut out, mut has) = (vec![0.0; vertices * 3], vec![false; vertices]);
    for v in 0..vertices {
        let (x, y, z) = (normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
        let l = styk_math::norm(&[x, y, z]);
        if l > 1e-6 {
            out[v * 3..v * 3 + 3].copy_from_slice(&[x / l, y / l, z / l]);
            has[v] = true;
        }
    }
    has.iter().any(|&h| h).then_some((out, has))
}

impl MeshPlan {
    /// Reads and compiles `_styk.spatialMesh`. `index_of` maps a joint handle to
    /// its segment index. Returns the reason when the mesh cannot be evaluated
    /// (the editor rejects such a file when it loads).
    pub fn compile(mesh: &Value, index_of: &dyn Fn(u32) -> Option<u32>) -> Result<MeshPlan, String> {
        let numbers = |key: &str| mesh.get(key).and_then(Value::numbers).ok_or_else(|| format!("a 3D mesh needs `{key}`"));
        let positions = numbers("positions")?;
        let (bones, weights, indices, materials, basis) = (numbers("bones")?, numbers("weights")?, numbers("indices")?, numbers("materials")?, numbers("basis")?);
        let vertices = positions.len() / 3;
        if positions.len() % 3 != 0 || vertices < 3 || bones.len() != vertices * 4 || weights.len() != vertices * 4 {
            return Err("a 3D mesh needs xyz positions and four bindings per vertex".into());
        }
        let triangles = indices.len() / 3;
        if indices.len() % 3 != 0 || triangles == 0 || materials.len() != triangles || basis.len() != 3 {
            return Err("a 3D mesh needs triangles, one colour each, and three reference joints".into());
        }
        if indices.iter().any(|&i| i < 0.0 || i as usize >= vertices) {
            return Err("3D mesh triangles must reference existing vertices".into());
        }
        let palette: Vec<[u8; 3]> = mesh
            .get("colors")
            .and_then(Value::elements)
            .map(|colors| colors.iter().filter_map(|c| c.numbers().filter(|c| c.len() == 3).map(|c| [c[0] as u8, c[1] as u8, c[2] as u8])).collect())
            .unwrap_or_default();
        if palette.is_empty() || materials.iter().any(|&m| m < 0.0 || m as usize >= palette.len()) {
            return Err("each 3D mesh triangle needs a colour".into());
        }
        let mut ordinals: std::collections::HashMap<u32, u32> = std::collections::HashMap::new();
        let mut order: Vec<u32> = Vec::new();
        let mut slots = vec![u32::MAX; vertices * 4];
        let mut packed = vec![0.0; vertices * 4];
        let mut counts = vec![0u8; vertices];
        for v in 0..vertices {
            for k in 0..4 {
                let bone = bones[v * 4 + k] as u32;
                if bone == 0 {
                    continue;
                }
                let index = index_of(bone).ok_or("a 3D mesh references a missing bone")?;
                let ordinal = *ordinals.entry(index).or_insert_with(|| {
                    order.push(index);
                    order.len() as u32 - 1
                });
                let at = v * 4 + counts[v] as usize;
                slots[at] = ordinal;
                packed[at] = weights[v * 4 + k];
                counts[v] += 1;
            }
            if counts[v] == 0 {
                return Err("every 3D mesh vertex needs a bone".into());
            }
        }
        let views = mesh.get("views").and_then(Value::as_f64).unwrap_or(0.0) as usize;
        let view_vertices = mesh.get("viewVertices").and_then(Value::numbers).unwrap_or_default();
        let view_points = mesh.get("viewPoints").and_then(Value::numbers).unwrap_or_default();
        let mut view_slot = vec![u32::MAX; vertices];
        if views != 0 {
            if ![4, 8].contains(&views) || view_points.len() != view_vertices.len() * views * 3 {
                return Err("view-corrected mesh vertices need four or eight positions each".into());
            }
            for (i, &v) in view_vertices.iter().enumerate() {
                *view_slot.get_mut(v as usize).ok_or("view-corrected vertices must exist")? = i as u32;
            }
        }
        // Textures (StykNowdz): kept only when a triangle shows one; the validator has checked their sizes.
        let texture_index = mesh.get("textureIndex").and_then(Value::numbers).unwrap_or_default();
        let uvs = mesh.get("uvs").and_then(Value::numbers).unwrap_or_default();
        let textured = texture_index.len() == triangles && uvs.len() == triangles * 6 && texture_index.iter().any(|&i| i >= 0.0);
        let (uvs, texture_slots) = if textured {
            (uvs.into_iter().map(|v| v as f32).collect(), texture_index.into_iter().map(|i| if i >= 0.0 && i < MESH_TEXTURES as f64 { i as i16 } else { -1 }).collect())
        } else {
            (Vec::new(), Vec::new())
        };
        let mut plan = MeshPlan {
            linear: mesh.get("skinning").and_then(Value::as_str) == Some("linear"),
            toon: ToonPlan::compile(mesh, triangles, vertices, index_of),
            normals: if mesh.get("toon").is_some() { custom_normals(mesh, vertices) } else { None },
            face: None,
            glow: None,
            cloth: None,
            hair: mesh.get("hair").and_then(|hair| crate::hair::HairPlan::compile(hair, index_of)),
            bendy: Vec::new(),
            parts: crate::surge::parts(mesh),
            surges: Default::default(),
            scene: false,
            puffs: mesh.get("puffs").and_then(Value::numbers).map(|p| crate::puffs::PuffPlan::compile(&p, vertices)).unwrap_or_default(),
            billow: mesh.get("billow").and_then(Value::numbers).filter(|b| b.len() == vertices * 3 && b.iter().any(|&a| a > 0.0)).map(|b| b.into_iter().map(|v| v as f32).collect()),
            ink: Vec::new(),
            uvs,
            texture_slots,
            texture_images: Vec::new(),
            texture_overlays: Vec::new(),
            vertices,
            triangles,
            positions,
            slots,
            weights: packed,
            counts,
            bones: order,
            indices: indices.into_iter().map(|i| i as u32).collect(),
            materials: materials.into_iter().map(|m| m as u16).collect(),
            palette,
            basis: [basis[0] as u32, basis[1] as u32, basis[2] as u32],
            base: mesh.get("z").and_then(Value::as_f64).unwrap_or(0.0),
            views,
            view_slot,
            view_points,
        };
        // Cloth (StykNowdz; [`crate::cloth`]): its points, pins, net and the bones it stays out of.
        plan.cloth = mesh.get("cloth").and_then(|cloth| crate::cloth::ClothPlan::compile(cloth, &plan.positions, &plan.indices, &plan.bones, index_of)).map(Arc::new);
        plan.ink = mesh.get("ink").and_then(Value::numbers).map(|ink| InkLine::compile(&ink, &plan.indices, vertices, plan.palette.len())).unwrap_or_default();
        Ok(plan)
    }
}

/// Per-pose values of one bone, as `boneValues` lays them out.
#[derive(Clone)]
struct Bone {
    q: [f64; 4],
    t: [f64; 3],
    origin: [f64; 3],
    axis: [f64; 3],
    stretch: f64,
    choice: Option<f64>,
    shape: Option<SpatialShape>,
    rest_length: f64,
    /// [`SpatialFrame::length`].
    length: f64,
    dual: [f64; 4],
    stretched: bool,
    /// `spatialViewInterpolation` for the mesh's view count.
    view: (usize, usize, f64, f64, f64, f64),
    /// The curve of a bendy bone that is bent now ([`crate::bendy`]).
    bend: Option<Box<crate::bendy::Bend>>,
}

impl Bone {
    fn of(f: &SpatialFrame, views: usize) -> Bone {
        Bone {
            q: f.q,
            t: f.t,
            origin: f.origin,
            axis: f.axis,
            stretch: f.stretch,
            choice: f.choice_scale,
            shape: f.shape,
            rest_length: f.rest_length,
            length: f.length,
            dual: f.dual,
            stretched: (f.stretch - 1.0).abs() > EPS,
            view: if views != 0 { view_interpolation(f, views) } else { (0, 0, 0.0, 1.0, 0.0, 0.0) },
            bend: None,
        }
    }

    /// The mesh's bones in a pose, the bendy ones curved as much as the pose has them (`bend`, 0 to 1). None when one was not evaluated.
    fn all(plan: &MeshPlan, frame: &dyn Fn(usize) -> Option<SpatialFrame>, bend: f64) -> Option<Vec<Bone>> {
        let mut bones: Vec<Bone> = plan.bones.iter().map(|&i| frame(i as usize).map(|f| Bone::of(&f, plan.views))).collect::<Option<_>>()?;
        for bendy in &plan.bendy {
            let (Some(at), Some(own)) = (plan.bones.iter().position(|&i| i == bendy.bone), frame(bendy.bone as usize)) else { continue };
            bones[at].bend = crate::bendy::bend(bendy, bend, &own, |i| frame(i as usize).map(|f| f.q), |p| bones[at].bind(p)).map(Box::new);
        }
        Some(bones)
    }

    /// How the bone moves a point at `p` at rest: its turn and the turn's dual part (one for the whole bone unless it is
    /// curved).
    fn motion(&self, p: [f64; 3]) -> ([f64; 4], [f64; 4]) {
        self.bend.as_ref().map_or((self.q, self.dual), |bend| bend.motion(p))
    }

    /// `framePoint`: `spatialPoint(frame, [x, y, z])` from the cached values, in the same order.
    fn point(&self, p: [f64; 3]) -> [f64; 3] {
        if let Some(bend) = &self.bend {
            let (q, dual) = bend.motion(p);
            return move_by_dual(q, dual, self.bind(p));
        }
        let [x, y, z] = self.bind(p);
        let [qx, qy, qz, qw] = self.q;
        let (tx, ty, tz) = (2.0 * (qy * z - qz * y), 2.0 * (qz * x - qx * z), 2.0 * (qx * y - qy * x));
        [x + qw * tx + qy * tz - qz * ty + self.t[0], y + qw * ty + qz * tx - qx * tz + self.t[1], z + qw * tz + qx * ty - qy * tx + self.t[2]]
    }

    /// `bindPoint`: the bone's part proportions, pose-choice scale and stretch, still in bind space (before its rotation
    /// and move).
    fn bind(&self, [x0, y0, z0]: [f64; 3]) -> [f64; 3] {
        let (mut x, mut y, mut z) = (x0, y0, z0);
        let [ox, oy, oz] = self.origin;
        let [ax, ay, az] = self.axis;
        if let Some(shape) = self.shape {
            let (rx, ry, rz) = (x0 - ox, y0 - oy, z0 - oz);
            let d = rx * ax + ry * ay + rz * az;
            let u = (d / self.rest_length).clamp(0.0, 1.0);
            let amount = shape.width * (1.0 + shape.taper * u * u * (3.0 - 2.0 * u)) - 1.0;
            x = x0 + (rx - d * ax) * amount;
            y = y0 + (ry - d * ay) * amount;
            z = z0 + (rz - d * az) * amount;
        }
        if let Some(choice) = self.choice {
            x = ox + (x - ox) * choice;
            y = oy + (y - oy) * choice;
            z = oz + (z - oz) * choice;
        } else if self.stretched {
            let s = self.stretch;
            let d = (x0 - ox) * ax + (y0 - oy) * ay + (z0 - oz) * az;
            x += d * (s - 1.0) * ax;
            y += d * (s - 1.0) * ay;
            z += d * (s - 1.0) * az;
        }
        [x, y, z]
    }

    /// Whether [`Bone::bind`] moves a point at all.
    fn deforms(&self) -> bool {
        self.shape.is_some() || self.choice.is_some() || self.stretched
    }
}

/// `blendedVertex`: a vertex bound to several bones (StykNowdz, src/skinning.mjs). By default dual quaternions, scale
/// separated: each bone's part proportions, pose-choice scale and stretch are applied in bind space and blended by
/// weight, then the blended dual quaternion moves the point, so a stretched, twisted limb keeps its thickness. A mesh
/// with `skinning: 'linear'` (Preserve Volume off) averages the point as each bone moves it instead.
/// Where vertex `v` is skinned to (figure space), without a view's correction.
fn skinned(plan: &MeshPlan, bones: &[Bone], v: usize) -> [f64; 3] {
    let p = [plan.positions[v * 3], plan.positions[v * 3 + 1], plan.positions[v * 3 + 2]];
    if plan.counts[v] == 1 { bones[plan.slots[v * 4] as usize].point(p) } else { blended(plan, bones, v, p) }
}

fn blended(plan: &MeshPlan, bones: &[Bone], v: usize, [px, py, pz]: [f64; 3]) -> [f64; 3] {
    let count = plan.counts[v] as usize;
    let base = v * 4;
    if plan.linear {
        let (mut sx, mut sy, mut sz, mut total) = (0.0, 0.0, 0.0, 0.0);
        for k in 0..count {
            let p = bones[plan.slots[base + k] as usize].point([px, py, pz]);
            let weight = plan.weights[base + k];
            sx += p[0] * weight;
            sy += p[1] * weight;
            sz += p[2] * weight;
            total += weight;
        }
        return [sx / total, sy / total, sz / total];
    }
    let first = bones[plan.slots[base] as usize].motion([px, py, pz]).0;
    let (mut x, mut y, mut z, mut w, mut dx, mut dy, mut dz, mut dw) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    let (mut ox, mut oy, mut oz) = (0.0, 0.0, 0.0);
    for k in 0..count {
        let b = &bones[plan.slots[base + k] as usize];
        let (q, dual) = b.motion([px, py, pz]);
        let own = plan.weights[base + k];
        let facing = q[0] * first[0] + q[1] * first[1] + q[2] * first[2] + q[3] * first[3];
        let weight = own * if facing < 0.0 { -1.0 } else { 1.0 };
        x += q[0] * weight;
        y += q[1] * weight;
        z += q[2] * weight;
        w += q[3] * weight;
        dx += dual[0] * weight;
        dy += dual[1] * weight;
        dz += dual[2] * weight;
        dw += dual[3] * weight;
        if b.deforms() {
            let [bx, by, bz] = b.bind([px, py, pz]);
            ox += (bx - px) * own;
            oy += (by - py) * own;
            oz += (bz - pz) * own;
        }
    }
    move_by_dual([x, y, z, w], [dx, dy, dz, dw], [px + ox, py + oy, pz + oz])
}

/// The blended rotation of a vertex bound to several bones (`blendedVertex`'s `rotation`): the weighted quaternions,
/// each turned to agree with the first, normalised. Custom normals turn by it.
fn blended_rotation(plan: &MeshPlan, bones: &[Bone], v: usize, p: [f64; 3]) -> [f64; 4] {
    let base = v * 4;
    let first = bones[plan.slots[base] as usize].motion(p).0;
    let mut q = [0.0; 4];
    for k in 0..plan.counts[v] as usize {
        let b = &bones[plan.slots[base + k] as usize];
        let (turn, _) = b.motion(p);
        let facing = turn[0] * first[0] + turn[1] * first[1] + turn[2] * first[2] + turn[3] * first[3];
        let weight = plan.weights[base + k] * if facing < 0.0 { -1.0 } else { 1.0 };
        for i in 0..4 {
            q[i] += turn[i] * weight;
        }
    }
    let norm = styk_math::norm(&q);
    q.map(|v| v / norm)
}

/// `moveByDual` (src/skinning.mjs): a point moved by a blended dual quaternion of any length (normalising divides by
/// the total weight).
pub(crate) fn move_by_dual([x, y, z, w]: [f64; 4], [dx, dy, dz, dw]: [f64; 4], [a, b, c]: [f64; 3]) -> [f64; 3] {
    let norm = styk_math::norm(&[x, y, z, w]);
    let (x, y, z, w, dx, dy, dz, dw) = (x / norm, y / norm, z / norm, w / norm, dx / norm, dy / norm, dz / norm, dw / norm);
    let (tx, ty, tz) = (2.0 * (y * c - z * b), 2.0 * (z * a - x * c), 2.0 * (x * b - y * a));
    [
        a + w * tx + y * tz - z * ty + 2.0 * (-dw * x + dx * w - dy * z + dz * y),
        b + w * ty + z * tx - x * tz + 2.0 * (-dw * y + dx * z + dy * w - dz * x),
        c + w * tz + x * ty - y * tx + 2.0 * (-dw * z - dx * y + dy * x + dz * w),
    ]
}

/// What a pose gives a figure mesh besides its bone frames.
pub struct MeshContext<'a> {
    pub root: [f64; 2],
    pub scale: f64,
    pub figure_angle: f64,
    pub mirror: bool,
    pub camera: Option<Camera>,
    /// A handle's position (0 is the root).
    pub joint: &'a dyn Fn(u32) -> Option<[f64; 2]>,
    /// The palette as this pose draws it.
    pub colors: Vec<[u8; 3]>,
    /// The pose's 2D face values (StykNowdz `_stykFace`), for a mesh with a face.
    pub face: Option<&'a crate::face::FaceValues>,
    /// How much of its bendy bones' curve the pose has (StykNowdz `_stykBendAmount`): 1 all of it, 0 straight bones.
    pub bend: f64,
    /// The whole figure's squash and stretch on screen (StykNowdz `_stykSquash`), before perspective.
    pub squash: Option<crate::squash::SquashMap>,
    /// StykNowdz: the scene camera's swing around the stage, which turns the figure about its root before perspective
    /// ([`crate::parallax::Swing::turn`]). `None` when the camera is not swung.
    pub swing: Option<crate::parallax::Swing>,
    /// StykNowdz: the time a billowing mesh churns at, in seconds ([`crate::billow`]).
    pub time: f64,
    /// StykNowdz: where the figure stood up to now, for a mesh that sheds puffs ([`crate::puffs`]).
    pub puffs: Option<&'a crate::puffs::Puffs>,
    /// StykNowdz: the cloth's ticks before this one ([`crate::cloth`]); without them the cloth is as its skin puts it.
    pub cloth: Option<&'a crate::cloth::ClothHistory>,
    /// StykNowdz: what an aura or lightning does with the model's hair and cape ([`crate::surge`]).
    pub surge: Option<&'a crate::surge::Surge>,
    /// StykNowdz, Layout view: each vertex as posed ([`MeshGeometry::points`], [`MeshGeometry::lightness`]) in place of the
    /// faces, which it draws itself.
    pub keep_points: bool,
    /// StykNowdz, shadows across models ([`crate::scene`]): where a 3D Nowdz model stands in the world its layer's models
    /// share, and the triangles the others cast that may fall on it. `None` for a mesh that shares no shadows.
    pub shadows: Option<crate::scene::Shadows<'a>>,
    /// Whether the shadows parts cast are wanted. Without them the faces are where they are, lit or in their own shade only.
    pub casts: bool,
    /// How the last build of the same mesh was cut by the shadows on it ([`crate::recast`]), and whether to keep how this one is.
    pub before: Option<crate::recast::Before<'a>>,
    pub remember: bool,
}

/// Where a pose's skin puts its mesh's cloth, and the body it stays out of ([`crate::cloth`]).
fn cloth_on(cloth: &crate::cloth::ClothPlan, plan: &MeshPlan, bones: &[Bone], root: [f64; 2], scale: f64) -> Arc<crate::cloth::ClothTick> {
    let points: Vec<[f64; 3]> = cloth.vertices.iter().map(|&v| skinned(plan, bones, v as usize)).collect();
    // Each body bone from its start to its end (its bind length along its axis, stretched as it is).
    let capsules: Vec<([f64; 3], [f64; 3], f64)> = cloth.colliders.iter().filter_map(|&(ordinal, radius)| {
        let bone = bones.get(ordinal as usize)?;
        let tip = [bone.origin[0] + bone.axis[0] * bone.length, bone.origin[1] + bone.axis[1] * bone.length, bone.origin[2] + bone.axis[2] * bone.length];
        Some((bone.point(bone.origin), bone.point(tip), radius))
    }).collect();
    Arc::new(crate::cloth::ClothTick { points: points.into(), capsules: capsules.into(), root, scale })
}

/// The cloth of [`evaluate_mesh`] alone ([`MeshGeometry::cloth`]), without posing the rest of the mesh. `None` without cloth or
/// when a bone was not evaluated.
pub fn cloth_tick(plan: &MeshPlan, frame: &dyn Fn(usize) -> Option<SpatialFrame>, bend: f64, root: [f64; 2], scale: f64) -> Option<Arc<crate::cloth::ClothTick>> {
    let cloth = plan.cloth.as_ref()?;
    Some(cloth_on(cloth, plan, &Bone::all(plan, frame, bend)?, root, scale))
}

/// `evaluateSpatialMeshSteps(plan, frames, context)`: skins and projects the
/// vertices, then keeps the faces that look at the viewer, clipped against the
/// near plane. `frame(i)` is the spatial frame of segment `i`. `None` when a
/// bone was not evaluated.
pub fn evaluate_mesh(plan: &MeshPlan, frame: &dyn Fn(usize) -> Option<SpatialFrame>, context: MeshContext<'_>) -> Option<MeshGeometry> {
    match context.shadows.as_ref().and_then(|s| s.posed) {
        Some(posed) => faces_of(plan, frame, context, posed.clone()),
        None => {
            let posed = Arc::new(pose(plan, frame, &context)?);
            faces_of(plan, frame, context, posed)
        }
    }
}

/// A mesh's vertices skinned, projected and lit: all of a pose but its faces ([`faces_of`]). A model whose layer shares shadows
/// is posed once, to find what it casts, and its faces made from that; and while only the shadows falling on it change (a
/// character dragged past a set), its faces alone are made again ([`crate::scene::Shadows::posed`]).
#[derive(Debug, Default)]
pub struct Posed {
    positions: Vec<f32>,
    depth: Vec<f32>,
    /// Each vertex's perspective divisor, for a textured mesh.
    divisors: Vec<f32>,
    /// With a camera, each vertex before its perspective.
    raw: Vec<f64>,
    /// With [`MeshContext::keep_points`], as [`MeshGeometry::points`].
    points: Vec<f32>,
    /// With toon shading: each vertex in view space, how lit it is, and the light.
    view: Vec<f64>,
    values: Option<crate::toon::Lightness>,
    light: Option<[f64; 3]>,
    parity: f64,
    cloth: Option<Arc<crate::cloth::ClothTick>>,
    shares: Option<Arc<crate::scene::ShadowShare>>,
}

impl Posed {
    /// Each vertex in view space, three numbers each (with toon shading).
    pub(crate) fn view(&self) -> &[f64] {
        &self.view
    }

    /// About how much memory it holds.
    pub(crate) fn bytes(&self) -> usize {
        (self.positions.len() + self.depth.len() + self.divisors.len() + self.points.len()) * 4 + (self.raw.len() + self.view.len() + self.values.as_ref().map_or(0, |v| v.light.len())) * 8
    }
}

fn pose(plan: &MeshPlan, frame: &dyn Fn(usize) -> Option<SpatialFrame>, context: &MeshContext<'_>) -> Option<Posed> {
    let &MeshContext { root, scale, figure_angle, mirror, camera, joint, ref squash, swing, time, puffs, cloth, surge, bend, keep_points, ref shadows, .. } = context;
    let bones = Bone::all(plan, frame, bend)?;
    let (o, bx, by) = (joint(plan.basis[0]), joint(plan.basis[1]), joint(plan.basis[2]));
    let n = plan.vertices;
    let (cs, sn) = (cos(figure_angle), sin(figure_angle));
    let sign = if mirror { -1.0 } else { 1.0 };
    let base = plan.base;
    let stride = plan.views * 3;
    let mut positions = vec![0f32; n * 2];
    let mut depth = vec![0f32; n];
    let mut raw = if camera.is_some() { vec![0f64; n * 3] } else { Vec::new() };
    // A textured mesh keeps each vertex's perspective divisor, so its pictures are sampled with perspective.
    let textured = !plan.texture_slots.is_empty();
    let mut divisors = if textured { vec![1f32; n] } else { Vec::new() };
    let mut points = if keep_points { vec![0f32; n * 3] } else { Vec::new() };
    let (dx, dy) = match (bx, o) {
        (Some(bx), Some(o)) => (bx[0] - o[0], bx[1] - o[1]),
        _ => (0.0, 0.0),
    };
    let den = dx * dx + dy * dy;
    let flat = o.filter(|_| den >= 1e-16);
    // Toon shading (StykNowdz): each point in view space (the figure's turn and mirror, unscaled), and custom normals
    // turned with each point's (blended) bone rotation, then the figure's.
    let toon = plan.toon.as_ref();
    let custom = plan.normals.as_ref().filter(|_| toon.is_some());
    let mut view = if toon.is_some() { vec![0f64; n * 3] } else { Vec::new() };
    let mut custom_view = if custom.is_some() { vec![0f64; n * 3] } else { Vec::new() };
    // Cloth: where its skin puts each cloth point on this tick (what the tick before it reads), and where it hangs now.
    let cloth_tick = plan.cloth.as_ref().map(|c| cloth_on(c, plan, &bones, root, scale));
    let hanging: Option<Vec<[f64; 3]>> = match (plan.cloth.as_ref(), cloth_tick.as_ref(), cloth) {
        (Some(plan_cloth), Some(now), Some(history)) => Some(crate::cloth::simulate(plan_cloth, history, now, mirror)),
        _ => None,
    };
    let cloth_slot = |v: usize| plan.cloth.as_ref().and_then(|c| c.slot.get(v).copied()).filter(|&s| s != u32::MAX);
    let followed: std::collections::HashMap<u32, u32> = plan.cloth.as_ref().map(|c| c.follow.iter().copied().collect()).unwrap_or_default();
    // An aura's or lightning's hold on the hair and cape: how far each point is moved as modelled, and how much of a cloth is
    // the effect's rather than the cloth's own.
    let blown = surge.map(|s| (s.plan.offsets(&s.now, n), crate::vfx::generated::particle::smoothstep(0.0, 0.25, s.now.strength())));
    for v in 0..n {
        let (mut px, mut py, mut pz) = (plan.positions[v * 3], plan.positions[v * 3 + 1], plan.positions[v * 3 + 2]);
        if let Some((moves, _)) = blown.as_ref() {
            let [mx, my, mz] = moves[v];
            (px, py, pz) = (px + mx, py + my, pz + mz);
        }
        if let Some(billow) = plan.billow.as_deref() {
            let [ox, oy, oz] = crate::billow::offset([billow[v * 3] as f64, billow[v * 3 + 1] as f64, billow[v * 3 + 2] as f64], [px, py, pz], time);
            (px, py, pz) = (px + ox, py + oy, pz + oz);
        }
        let point = if plan.counts[v] == 1 {
            let bone = &bones[plan.slots[v * 4] as usize];
            let view = plan.view_slot[v];
            if view != u32::MAX {
                let (index, next, t, cos, sin, k) = bone.view;
                let (a, c) = (view as usize * stride + index * 3, view as usize * stride + next * 3);
                let views = &plan.view_points;
                let (x, y, z) = (views[a] + (views[c] - views[a]) * t, views[a + 1] + (views[c + 1] - views[a + 1]) * t, views[a + 2] + (views[c + 2] - views[a + 2]) * t);
                px += (bone.origin[0] + x * cos - z * sin - px) * k;
                py += (bone.origin[1] + y - py) * k;
                pz += (bone.origin[2] + x * sin + z * cos - pz) * k;
            }
            bone.point([px, py, pz])
        } else {
            blended(plan, &bones, v, [px, py, pz])
        };
        let posed = point;
        // A cloth point hangs where the cloth put it (a billowing cloth churns about there, as its skin would have it);
        // an outline's point keeps its place beside it.
        let point = match (hanging.as_ref(), cloth_slot(v), followed.get(&(v as u32))) {
            (Some(hanging), Some(s), _) if !plan.cloth.as_ref().is_some_and(|c| c.pinned[s as usize]) => {
                let hung = hanging[s as usize];
                if plan.billow.is_some() {
                    let bare = skinned(plan, &bones, v);
                    [hung[0] + point[0] - bare[0], hung[1] + point[1] - bare[1], hung[2] + point[2] - bare[2]]
                } else {
                    hung
                }
            }
            (Some(hanging), None, Some(&s)) => {
                let (from, to) = (cloth_tick.as_ref().map_or([0.0; 3], |t| t.points[s as usize]), hanging[s as usize]);
                [point[0] + to[0] - from[0], point[1] + to[1] - from[1], point[2] + to[2] - from[2]]
            }
            _ => point,
        };
        // Hair or a cape set as cloth is let go of as the effect takes it, and hangs again as it lets go.
        let point = match blown.as_ref() {
            Some(&(ref moves, hold)) if point != posed && moves[v] != [0.0; 3] => std::array::from_fn(|k| point[k] + (posed[k] - point[k]) * hold),
            _ => point,
        };
        // The point in view space (the figure's turn and mirror, unscaled), turned by the camera's swing.
        let turned = [point[0] * cs - point[1] * sign * sn, point[0] * sn + point[1] * sign * cs, point[2]];
        let turned = swing.map_or(turned, |s| s.turn(turned));
        if toon.is_some() {
            view[v * 3] = turned[0];
            view[v * 3 + 1] = turned[1];
            view[v * 3 + 2] = turned[2];
        }
        if let Some((normals, _)) = custom.filter(|(_, has)| has[v]) {
            let q = if plan.counts[v] == 1 { bones[plan.slots[v * 4] as usize].motion([px, py, pz]).0 } else { blended_rotation(plan, &bones, v, [px, py, pz]) };
            let [nx, ny, nz] = crate::rig::quat_rotate(q, [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]]);
            let normal = [nx * cs - ny * sign * sn, nx * sn + ny * sign * cs, nz];
            let normal = swing.map_or(normal, |s| s.turn(normal));
            custom_view[v * 3] = normal[0];
            custom_view[v * 3 + 1] = normal[1];
            custom_view[v * 3 + 2] = normal[2];
        }
        let [x, y] = {
            let flat = [root[0] + turned[0] * scale, root[1] + turned[1] * scale];
            squash.map_or(flat, |q| q.map(flat))
        };
        if keep_points {
            points[v * 3] = x as f32;
            points[v * 3 + 1] = y as f32;
            points[v * 3 + 2] = (turned[2] * scale) as f32;
        }
        let (sx, sy, d);
        match &camera {
            Some(camera) => {
                let rz = turned[2] * scale;
                let q = camera.divisor(rz);
                if textured {
                    divisors[v] = q as f32;
                }
                sx = camera.root[0] + (x - camera.root[0]) / q;
                sy = camera.root[1] + (y - camera.root[1]) / q;
                d = base + camera.depth(rz, q) / camera.scale;
                raw[v * 3] = x;
                raw[v * 3 + 1] = y;
                raw[v * 3 + 2] = rz;
            }
            None => {
                sx = x;
                sy = y;
                d = match flat {
                    Some(o) => base + ((root[0] + turned[2] * scale * cs - o[0]) * dx + (root[1] + turned[2] * scale * sn - o[1]) * dy) / den,
                    None => base,
                };
            }
        }
        positions[v * 2] = sx as f32;
        positions[v * 2 + 1] = sy as f32;
        depth[v] = d as f32;
    }
    // Puffs: each blob is placed whole about its part's middle where its puff is now, or folded to a point when it
    // holds none. A round blob turns into itself, so only where it is and how big matter.
    for plan_puffs in &plan.puffs {
        let mut middle = [0.0f64; 4];
        let mut middle_view = [0.0f64; 3];
        for v in plan_puffs.from..plan_puffs.from + plan_puffs.count {
            middle[0] += positions[v * 2] as f64;
            middle[1] += positions[v * 2 + 1] as f64;
            middle[2] += depth[v] as f64;
            if toon.is_some() {
                for k in 0..3 {
                    middle_view[k] += view[v * 3 + k];
                }
            }
        }
        let count = plan_puffs.count as f64;
        let (mx, my, md) = (middle[0] / count, middle[1] / count, middle[2] / count);
        middle_view.iter_mut().for_each(|c| *c /= count);
        let unscaled = if scale.is_finite() && scale.abs() > 1e-9 { scale.abs() } else { 1.0 };
        for k in 0..plan_puffs.blobs {
            let first = plan_puffs.start + k * plan_puffs.per;
            let shown = puffs.and_then(|p| crate::puffs::blob(plan_puffs, k, p, scale));
            // The blob's own middle and size as it was made.
            let mut rest = [0.0f64; 3];
            for v in first..first + plan_puffs.per {
                for c in 0..3 {
                    rest[c] += plan.positions[v * 3 + c] / plan_puffs.per as f64;
                }
            }
            let radius = (0..3).map(|c| (plan.positions[first * 3 + c] - rest[c]).powi(2)).sum::<f64>().sqrt().max(1e-9);
            let (place, size) = shown.unwrap_or(([0.0, 0.0], 0.0));
            let reach = plan_puffs.size * (if plan_puffs.many { 0.14 } else { 0.18 }) * unscaled * size;
            for v in first..first + plan_puffs.per {
                let unit = [(plan.positions[v * 3] - rest[0]) / radius * sign, (plan.positions[v * 3 + 1] - rest[1]) / radius, (plan.positions[v * 3 + 2] - rest[2]) / radius];
                positions[v * 2] = (mx + place[0] + unit[0] * reach) as f32;
                positions[v * 2 + 1] = (my + place[1] + unit[1] * reach) as f32;
                depth[v] = md as f32;
                if toon.is_some() {
                    for c in 0..3 {
                        view[v * 3 + c] = middle_view[c] + unit[c] * reach / unscaled + if c < 2 { place[c] / unscaled } else { 0.0 };
                    }
                }
            }
        }
    }
    let parity = match (o, bx, by) {
        (Some(o), Some(_), Some(by)) => js_sign(dx * (by[1] - o[1]) - dy * (by[0] - o[0])),
        _ => 0.0,
    };
    // Toon shading: a face turned from the light takes its colour's shadow twin (`shadow_at` on). Its outward normal is
    // the view-space cross product signed like the on-screen winding test, so it agrees with which faces show; smooth
    // vertex normals (area-weighted face normals, or custom ones) give a clean shadow edge across small faces.
    // The light now (a keyed light turns with its control bone).
    let light = toon.map(|toon| toon.light_now(|i| frame(i).map(|f| f.stretch)));
    // StykNowdz, shadows across models: what this one brings to its layer's; alone when no more is asked for.
    let shares = shadows.as_ref().zip(toon).zip(light).filter(|_| parity == 1.0 || parity == -1.0).map(|((s, toon), light)| Arc::new(crate::scene::ShadowShare::of(s.space, toon, &plan.indices, &view, light)));
    let normals: Option<Vec<f64>> = toon.filter(|_| parity == 1.0 || parity == -1.0).map(|_| {
        let mut normals = vec![0.0; n * 3];
        for t in 0..plan.triangles {
            let (a, b, c) = (plan.indices[t * 3] as usize * 3, plan.indices[t * 3 + 1] as usize * 3, plan.indices[t * 3 + 2] as usize * 3);
            let (ux, uy, uz) = (view[b] - view[a], view[b + 1] - view[a + 1], view[b + 2] - view[a + 2]);
            let (vx, vy, vz) = (view[c] - view[a], view[c + 1] - view[a + 1], view[c + 2] - view[a + 2]);
            let (nx, ny, nz) = ((uy * vz - uz * vy) * parity, (uz * vx - ux * vz) * parity, (ux * vy - uy * vx) * parity);
            for v in [a, b, c] {
                normals[v] += nx;
                normals[v + 1] += ny;
                normals[v + 2] += nz;
            }
        }
        // Custom normals replace the smooth ones; turned like the points, they stay outward as they are.
        if let Some((_, has)) = custom {
            for v in (0..n).filter(|&v| has[v]) {
                normals[v * 3..v * 3 + 3].copy_from_slice(&custom_view[v * 3..v * 3 + 3]);
            }
        }
        normals
    });
    // Each point's lightness (and rim and shine distances) this frame.
    let values = toon.zip(normals.as_ref()).zip(light).map(|((toon, normals), light)| crate::toon::Lightness::of(toon, normals, light));
    Some(Posed { positions, depth, divisors, raw, points, view, values, light, parity, cloth: cloth_tick, shares })
}

/// The faces of a posed mesh that look at the viewer, shaded, clipped and textured.
fn faces_of(plan: &MeshPlan, frame: &dyn Fn(usize) -> Option<SpatialFrame>, context: MeshContext<'_>, posed: Arc<Posed>) -> Option<MeshGeometry> {
    let MeshContext { scale, camera, colors, face, keep_points, shadows, casts, before, remember, .. } = context;
    if shadows.as_ref().is_some_and(|s| s.only) {
        let mut share = Faces::new(Vec::new(), Vec::new(), 0).finish(Vec::new());
        share.shares = posed.shares.clone();
        share.posed = Some(posed);
        return Some(share);
    }
    let n = plan.vertices;
    let base = plan.base;
    let near = camera.map_or(f64::INFINITY, |c| c.near());
    let textured = !plan.texture_slots.is_empty();
    let toon = plan.toon.as_ref();
    // Kept for the next build where the layer shares shadows, else its own to take.
    let held = shadows.is_some().then(|| posed.clone());
    let (positions, depth, divisors, points, posed) = match Arc::try_unwrap(posed) {
        Ok(mut posed) => (std::mem::take(&mut posed.positions), std::mem::take(&mut posed.depth), std::mem::take(&mut posed.divisors), std::mem::take(&mut posed.points), Arc::new(posed)),
        Err(posed) => (posed.positions.clone(), posed.depth.clone(), posed.divisors.clone(), posed.points.clone(), posed),
    };
    let Posed { raw, view, values, light, parity, .. } = &*posed;
    let (light, parity) = (*light, *parity);
    let mut faces = Faces::new(positions, depth, plan.triangles);
    if textured {
        faces = faces.textured(divisors, plan.triangles);
    }
    let mut colors = colors;
    // Every tone's colours after the palette's.
    let tones = toon.map(|toon| crate::toon::Tones::build(toon, &mut colors));
    let shadow_at = tones.as_ref().map_or(colors.len() as u16, |tones| tones.palette);
    // StykNowdz, shadows across models: the triangles the layer's other models cast that may fall here, in this mesh's
    // view space, cast along its own light as its own shadows are. Where one stands still beside another their places there
    // come out the same to the last bits but one as the camera moves past both, so they are rounded well under a hair, and
    // what was cut of them last time still holds ([`crate::recast`]).
    let still = |v: f64| (v * 1048576.0).round() / 1048576.0;
    let foreign: Vec<crate::recast::Foreign> = shadows.as_ref().map(|s| s.falling.iter().map(|&(i, t)| (i, t.map(|p| s.space.view(p).map(still)))).collect()).unwrap_or_default();
    let shaded = toon.zip(light).filter(|_| casts && values.is_some() && !keep_points);
    let kept = before.zip(shaded).and_then(|(before, (toon, light))| crate::recast::Kept::of(before.cuts, toon, &plan.indices, &posed, light, &foreign));
    let casters = shaded.and_then(|(toon, light)| crate::recast::Falling::of(toon, &plan.indices, view, light, &foreign, kept.as_ref().and_then(|kept| kept.own())));
    let mut cuts_made: Vec<Option<Cut>> = if remember && casters.is_some() { vec![None; plan.triangles] } else { Vec::new() };
    // Whether a face needs more than the plain lit/shadow cut: further tones or cast shadows.
    let banded = toon.is_some_and(|toon| !toon.extra_tones().is_empty()) || casters.is_some();
    // The lightness a face is in shadow below.
    let darkest = toon.and_then(|toon| toon.levels().last().copied());
    // Each point's tone on a face that is not shiny, found once for the faces round it.
    let point_tones: Vec<crate::toon::Tone> = toon.zip(values.as_ref()).filter(|_| banded).map(|(toon, values)| (0..n).map(|v| crate::toon::Lightness::tone(toon, values.light[v], values.rim.as_ref().map(|r| r[v]), None, false)).collect()).unwrap_or_default();
    // A clean shadow edge: each point's distance past the cut-off; faces that straddle it are cut along the exact line,
    // at points shared by neighbouring faces so nothing cracks.
    let side: Option<Vec<f64>> = toon.zip(values.as_ref()).map(|(toon, values)| values.light.iter().map(|l| l - toon.threshold).collect());
    // Cuts inside a face (where two lines' cuts meet), each with its weights on the face's corners, for its texture.
    let mut inside: FastMap<u32, [f64; 3]> = FastMap::default();
    let mut cuts: FastMap<(usize, usize), u32> = FastMap::default();
    let mut cut_from: FastMap<u32, (usize, usize, f64)> = FastMap::default();
    // Triangle `t`'s corner texture coordinates and the picture it shows.
    let corner_uvs = |t: usize| -> [f32; 6] { if textured { plan.uvs[t * 6..t * 6 + 6].try_into().unwrap() } else { [0.0; 6] } };
    let image_of = |t: usize| -> u32 {
        let slot = if textured { plan.texture_slots[t] } else { -1 };
        if slot < 0 { NO_IMAGE } else { plan.texture_images.get(slot as usize).copied().unwrap_or(NO_IMAGE) }
    };
    // Where a point of a mesh stands through the camera: x, y, its depth and its divisor.
    let through = |camera: &Camera, [x, y, z]: [f64; 3]| -> [f64; 4] {
        let q = camera.divisor(z);
        [camera.root[0] + (x - camera.root[0]) / q, camera.root[1] + (y - camera.root[1]) / q, base + camera.depth(z, q) / camera.scale, q]
    };
    let whole_face = crate::cast::whole();
    let (mut room, mut seen) = (crate::cast::Room::default(), Vec::new());
    // In the pose of the last build, with other shadows on it: the faces they leave as they were are copied from that.
    let copied = before.zip(kept.as_ref()).filter(|_| remember && casters.is_some()).and_then(|(before, kept)| before.mesh.filter(|mesh| mesh.colors == colors).and_then(|mesh| kept.copying(mesh, &posed, &plan.indices, &mut seen)));
    let whole = copied.as_ref().and(kept.as_ref()).map(|kept| kept.whole());
    let (mut copying, mut band_cuts) = copied.map_or_else(Default::default, |(copying, edges)| (Some(copying), edges));
    if let Some(copying) = &copying {
        cuts_made = copying.cuts();
        faces = Faces::new(copying.mesh.positions.clone(), copying.mesh.depth.clone(), copying.mesh.materials.len() + 1024);
        if textured {
            faces = faces.textured(copying.mesh.w.clone(), copying.mesh.materials.len() + 1024);
        }
    }
    let mut starts: Vec<u32> = Vec::with_capacity(if remember && casters.is_some() { plan.triangles + 1 } else { 0 });
    let mut used = vec![false; n];
    // Which triangles show (ink lines draw beside them).
    let mut shown = vec![false; if plan.ink.is_empty() { 0 } else { plan.triangles }];
    // A parity of zero (a flattened reference) or NaN hides every face. Asked for the points alone, none is made.
    if (parity == 1.0 || parity == -1.0) && !keep_points {
        for t in 0..plan.triangles {
            if let Some(copying) = copying.as_mut() {
                if !copying.again[t] {
                    continue;
                }
                copying.up_to(t, &mut faces, &mut starts);
            }
            if !cuts_made.is_empty() {
                starts.push(faces.count() as u32);
            }
            let (a, b, c) = (plan.indices[t * 3] as usize, plan.indices[t * 3 + 1] as usize, plan.indices[t * 3 + 2] as usize);
            // A point's texture coordinates within face `t`: a corner's own, or blended along the edge a shadow cut is on.
            let corner = |v: usize, k: usize| -> f64 {
                let at = if plan.indices[t * 3] as usize == v { 0 } else if plan.indices[t * 3 + 1] as usize == v { 1 } else { 2 };
                corner_uvs(t)[at * 2 + k] as f64
            };
            let uv_of = |v: u32, k: usize, cut_from: &FastMap<u32, (usize, usize, f64)>, inside: &FastMap<u32, [f64; 3]>| -> f32 {
                if (v as usize) < n {
                    return corner(v as usize, k) as f32;
                }
                if let Some(w) = inside.get(&v) {
                    let at = |i: usize| corner(plan.indices[t * 3 + i] as usize, k);
                    return (w[0] * at(0) + w[1] * at(1) + w[2] * at(2)) as f32;
                }
                cut_from.get(&v).map_or(0.0, |&(lo, hi, s)| (corner(lo, k) + (corner(hi, k) - corner(lo, k)) * s) as f32)
            };
            let emit = |faces: &mut Faces, cut_from: &FastMap<u32, (usize, usize, f64)>, inside: &FastMap<u32, [f64; 3]>, [p, q, r]: [u32; 3], m: u16| {
                let z = (faces.depth[p as usize] as f64 + faces.depth[q as usize] as f64 + faces.depth[r as usize] as f64) / 3.0;
                faces.push(p, q, r, m, z);
                if textured {
                    let uv = |v: u32, k: usize| uv_of(v, k, cut_from, inside);
                    faces.texture([uv(p, 0), uv(p, 1), uv(q, 0), uv(q, 1), uv(r, 0), uv(r, 1)], image_of(t));
                }
            };
            let m = plan.materials[t];
            let flat_face = toon.is_some_and(|toon| toon.flat[t]);
            // The shadows other parts cast on this face; a part with Shadows off takes them too, evenly lit otherwise.
            // An ink outline shell takes none (it is never shaded), so it costs no search.
            let shell = toon.is_some_and(|toon| toon.shells.get(t).copied().unwrap_or(false));
            // Nor does a face wholly turned from the light, in its own shadow whatever falls on it.
            let dark = !flat_face && darkest.zip(values.as_ref()).is_some_and(|(level, values)| [a, b, c].iter().all(|&v| values.light[v] < level));
            let casters = casters.as_ref().filter(|_| !shell && !dark);
            // Where a point of the face with these weights on its corners shows.
            let place = camera.as_ref().map(|camera| {
                let raw = &raw;
                move |w: [f64; 3]| through(camera, std::array::from_fn(|k| w[0] * raw[a * 3 + k] + w[1] * raw[b * 3 + k] + w[2] * raw[c * 3 + k]))
            });
            let place = place.as_ref().map(|place| place as &dyn Fn([f64; 3]) -> [f64; 4]);
            let shiny = toon.is_some_and(|toon| toon.shiny.get(t).copied().unwrap_or(false));
            let whole = camera.is_none() || (raw[a * 3 + 2] <= near && raw[b * 3 + 2] <= near && raw[c * 3 + 2] <= near);
            if whole {
                let p = &faces.positions;
                let (ax, ay) = (p[a * 2] as f64, p[a * 2 + 1] as f64);
                let (ux, uy, vx, vy) = (p[b * 2] as f64 - ax, p[b * 2 + 1] as f64 - ay, p[c * 2] as f64 - ax, p[c * 2 + 1] as f64 - ay);
                if (ux * vy - uy * vx) * parity <= js_max(ux * ux + uy * uy, vx * vx + vy * vy) * 2e-7 {
                    continue;
                }
                if let Some(s) = shown.get_mut(t) {
                    *s = true;
                }
                // How the shadows cut it: as last time where nothing that decides it moved.
                let cut = match casters {
                    None => Cut::Free,
                    Some(casters) => {
                        let cut = match kept.as_ref().and_then(|kept| kept.cut(t, [a, b, c], view, &mut seen)) {
                            Some(cut) => cut.clone(),
                            None => Cut::of(&whole_face, &casters.on(t, [a, b, c], &mut seen), &mut room),
                        };
                        if let Some(made) = cuts_made.get_mut(t) {
                            *made = Some(cut.clone());
                        }
                        cut
                    }
                };
                match (side.as_ref().filter(|_| !flat_face || !cut.is_free()), banded) {
                    (None, _) => emit(&mut faces, &cut_from, &inside, [a as u32, b as u32, c as u32], m),
                    (Some(_), true) => {
                        // Toon tones (StykNowdz, crate::toon): the face cut along every line where its tone changes.
                        let (toon, values, tones) = (toon.unwrap(), values.as_ref().unwrap(), tones.as_ref().unwrap());
                        let tone = |v: usize| if shiny { crate::toon::Lightness::tone(toon, values.light[v], values.rim.as_ref().map(|r| r[v]), values.shine.as_ref().map(|s| s[v]), true) } else { point_tones[v] };
                        let first = tone(a);
                        if cut.is_free() && first == tone(b) && first == tone(c) {
                            emit(&mut faces, &cut_from, &inside, [a as u32, b as u32, c as u32], tones.of(first, m));
                        } else {
                            let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut band_cuts, corners: [a, b, c], place };
                            let parts = cutter.tones(&whole_face, toon, values, shiny, flat_face, &cut);
                            for (polygon, tone) in parts {
                                for i in 1..polygon.len().saturating_sub(1) {
                                    emit(&mut faces, &cut_from, &inside, [polygon[0].0, polygon[i].0, polygon[i + 1].0], tones.of(tone, m));
                                }
                            }
                        }
                    }
                    (Some(side), false) => {
                        let (la, lb, lc) = (side[a] >= 0.0, side[b] >= 0.0, side[c] >= 0.0);
                        if la == lb && lb == lc {
                            emit(&mut faces, &cut_from, &inside, [a as u32, b as u32, c as u32], if la { m } else { m + shadow_at });
                        } else {
                            // Turned so `p` is the corner alone on its side, keeping the winding.
                            let (p, q, r, lit) = if la != lb && la != lc { (a, b, c, la) } else if lb != la && lb != lc { (b, c, a, lb) } else { (c, a, b, lc) };
                            let mut cut = |faces: &mut Faces, cut_from: &mut FastMap<u32, (usize, usize, f64)>, p: usize, q: usize| -> u32 {
                                let (lo, hi) = (p.min(q), p.max(q));
                                if let Some(&at) = cuts.get(&(lo, hi)) {
                                    return at;
                                }
                                let s = side[lo] / (side[lo] - side[hi]);
                                let [x, y, d, q] = match camera.as_ref() {
                                    // Halfway along an edge is not halfway on screen in perspective.
                                    Some(camera) => through(camera, std::array::from_fn(|k| raw[lo * 3 + k] + (raw[hi * 3 + k] - raw[lo * 3 + k]) * s)),
                                    None => {
                                        let lerp = |from: f32, to: f32| from as f64 + (to as f64 - from as f64) * s;
                                        [lerp(faces.positions[lo * 2], faces.positions[hi * 2]), lerp(faces.positions[lo * 2 + 1], faces.positions[hi * 2 + 1]), lerp(faces.depth[lo], faces.depth[hi]), 1.0]
                                    }
                                };
                                let at = faces.vertex(x, y, d, q);
                                cuts.insert((lo, hi), at);
                                cut_from.insert(at, (lo, hi, s));
                                at
                            };
                            let pq = cut(&mut faces, &mut cut_from, p, q);
                            let rp = cut(&mut faces, &mut cut_from, r, p);
                            let (own, other) = if lit { (m, m + shadow_at) } else { (m + shadow_at, m) };
                            emit(&mut faces, &cut_from, &inside, [p as u32, pq, rp], own);
                            emit(&mut faces, &cut_from, &inside, [pq, q as u32, r as u32], other);
                            emit(&mut faces, &cut_from, &inside, [pq, r as u32, rp], other);
                        }
                    }
                }
                used[a] = true;
                used[b] = true;
                used[c] = true;
                continue;
            }
            let camera = camera.as_ref().expect("only a perspective pose clips");
            let clipped = clip_near(&raw, [a, b, c], near);
            if clipped.len() < 3 {
                continue;
            }
            let projected: Vec<[f64; 3]> = clipped.iter().map(|&p| through(camera, p)).map(|[x, y, d, _]| [x, y, d]).collect();
            let p0 = projected[0];
            let (mut area, mut extent) = (0.0f64, 0.0f64);
            for i in 1..projected.len() {
                let (ux, uy) = (projected[i][0] - p0[0], projected[i][1] - p0[1]);
                extent = js_max(extent, ux * ux + uy * uy);
                if i + 1 < projected.len() {
                    area += ux * (projected[i + 1][1] - p0[1]) - uy * (projected[i + 1][0] - p0[0]);
                }
            }
            if area * parity <= extent * 2e-7 {
                continue;
            }
            if let Some(s) = shown.get_mut(t) {
                *s = true;
            }
            if let Some(made) = cuts_made.get_mut(t).filter(|_| casters.is_some()) {
                *made = Some(Cut::Clipped);
            }
            // What is left of a shaded face takes its tones and the shadows on it as a whole one does.
            if let (Some(toon), Some(values), Some(tones)) = (toon, values.as_ref(), tones.as_ref()) {
                let prints = casters.map(|casters| casters.on(t, [a, b, c], &mut seen)).unwrap_or_default();
                if !flat_face || !prints.is_empty() {
                    let (left, _) = crate::cast::split(&whole_face, [a, b, c].map(|v| near - raw[v * 3 + 2]), crate::toon::KEY_NEAR);
                    let cut = Cut::of(&left, &prints, &mut room);
                    let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut band_cuts, corners: [a, b, c], place };
                    for (polygon, tone) in cutter.tones(&left, toon, values, shiny, flat_face, &cut) {
                        for i in 1..polygon.len() - 1 {
                            emit(&mut faces, &cut_from, &inside, [polygon[0].0, polygon[i].0, polygon[i + 1].0], tones.of(tone, m));
                        }
                    }
                    for v in [a, b, c] {
                        used[v] |= raw[v * 3 + 2] <= near;
                    }
                    continue;
                }
            }
            let ids: Vec<u32> = projected.iter().zip(&clipped).map(|(&[x, y, d], corner)| faces.vertex(x, y, d, camera.divisor(corner[2]))).collect();
            let value = projected.iter().fold(0.0, |s, p| s + p[2]) / projected.len() as f64;
            // The clipped corners' texture coordinates, blended along the edges the near plane cuts.
            let uv = if textured {
                let own = corner_uvs(t);
                clip_near_uv(&raw, [a, b, c], [[own[0] as f64, own[1] as f64], [own[2] as f64, own[3] as f64], [own[4] as f64, own[5] as f64]], near)
            } else {
                Vec::new()
            };
            for i in 1..ids.len() - 1 {
                faces.push(ids[0], ids[i], ids[i + 1], m, value);
                if textured {
                    let at = |k: usize| uv[k].map(|v| v as f32);
                    let (p, q, r) = (at(0), at(i), at(i + 1));
                    faces.texture([p[0], p[1], q[0], q[1], r[0], r[1]], image_of(t));
                }
            }
        }
    }
    let whole_copied = copying.is_some();
    match copying {
        Some(copying) => copying.rest(&mut faces, &mut starts),
        None if !cuts_made.is_empty() => starts.push(faces.count() as u32),
        None => {}
    }
    for v in (0..n).filter(|&v| used[v] && !whole_copied) {
        faces.include(v);
    }
    // Ink lines (StykNowdz Mark Ink Line): a thin band along each marked edge beside a face that shows, a hair nearer
    // than the surface so the face never covers it, and hidden with the surface behind what is in front.
    if !whole_copied && !plan.ink.is_empty() && (parity == 1.0 || parity == -1.0) {
        let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
        for v in (0..n).filter(|&v| used[v]) {
            lo = lo.min(faces.depth[v]);
            hi = hi.max(faces.depth[v]);
        }
        let nearer = if hi > lo { (hi - lo) as f64 * 4e-3 } else { 1e-6 };
        for line in &plan.ink {
            if !line.faces.iter().any(|&t| shown.get(t as usize).copied().unwrap_or(false)) {
                continue;
            }
            let (a, b) = (line.a as usize, line.b as usize);
            if camera.is_some() && (raw[a * 3 + 2] > near || raw[b * 3 + 2] > near) {
                continue;
            }
            let (pa, pb) = ([faces.positions[a * 2] as f64, faces.positions[a * 2 + 1] as f64], [faces.positions[b * 2] as f64, faces.positions[b * 2 + 1] as f64]);
            let (dx, dy) = (pb[0] - pa[0], pb[1] - pa[1]);
            let length = (dx * dx + dy * dy).sqrt();
            if !(length > 1e-9) {
                continue;
            }
            // Half its width on screen at each end: thinner farther off with perspective.
            let width = |v: usize| line.half as f64 * scale / camera.as_ref().map_or(1.0, |camera| camera.divisor(raw[v * 3 + 2]));
            let (ox, oy) = (-dy / length, dx / length);
            let (wa, wb) = (width(a), width(b));
            let (da, db) = (faces.depth[a] as f64 + nearer, faces.depth[b] as f64 + nearer);
            let (qa, qb) = (faces.divisor(a), faces.divisor(b));
            let places = [
                [pa[0] + ox * wa, pa[1] + oy * wa],
                [pb[0] + ox * wb, pb[1] + oy * wb],
                [pb[0] - ox * wb, pb[1] - oy * wb],
                [pa[0] - ox * wa, pa[1] - oy * wa],
            ];
            // Wound as the faces that show are.
            let turn = {
                let (p, q, r) = (places[0], places[1], places[2]);
                ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) * parity
            };
            let corners = [
                faces.vertex(places[0][0], places[0][1], da, qa),
                faces.vertex(places[1][0], places[1][1], db, qb),
                faces.vertex(places[2][0], places[2][1], db, qb),
                faces.vertex(places[3][0], places[3][1], da, qa),
            ];
            let order = if turn > 0.0 { [corners[0], corners[1], corners[2], corners[3]] } else { [corners[0], corners[3], corners[2], corners[1]] };
            let z = (da + db) / 2.0;
            for tri in [[order[0], order[1], order[2]], [order[0], order[2], order[3]]] {
                faces.push(tri[0], tri[1], tri[2], line.color, z);
                faces.texture([0.0; 6], NO_IMAGE);
            }
        }
    }
    let mut geometry = faces.finish(colors);
    if keep_points {
        geometry.points = points;
        geometry.lightness = side.as_ref().map(|side| side.iter().map(|&l| l as f32).collect()).unwrap_or_default();
        geometry.parity = if parity == 1.0 || parity == -1.0 { parity as f32 } else { 0.0 };
    }
    geometry.shadow = toon.map(|toon| (shadow_at, toon.shade_number()));
    if let (Some(toon), Some(tones)) = (toon, tones.as_ref()) {
        geometry.tones = tones.starts.iter().filter(|(tone, _)| *tone != crate::toon::Tone::Shadow).map(|&(tone, at)| (tone, at, toon.tone_number(tone))).collect();
    }
    geometry.overlays = plan.texture_images.iter().zip(&plan.texture_overlays).filter(|&(&image, &overlay)| overlay && image != NO_IMAGE).map(|(&image, _)| image).collect();
    // A 2D face: its drawings for this pose, laid over the faces that show its texture.
    geometry.face = plan.face.as_ref().and_then(|plan_face| {
        let image = plan.texture_images.get(plan_face.slot).copied().filter(|&i| i != NO_IMAGE)?;
        // An eye with a control bone (StykNowdz) also looks where the bone points.
        let aims = crate::face::aims(plan_face, frame);
        Some(Arc::new(crate::face::FaceDraw { image, decals: crate::face::decals(plan_face, face, &aims) }))
    });
    // Glowing marks: as much as the control bone is stretched past its rest length.
    geometry.cloth = posed.cloth.clone();
    geometry.shares = posed.shares.clone();
    geometry.posed = held;
    geometry.cuts = casters.filter(|_| remember).map(|casters| Arc::new(casters.keep(posed.clone(), cuts_made, crate::recast::Laid { starts, edges: band_cuts, whole: whole.unwrap_or(geometry.depth.len()) })));
    geometry.glow = plan.glow.as_ref().and_then(|glow| {
        let strength = crate::glow::strength(frame(glow.control).map_or(1.0, |f| f.stretch));
        crate::glow::draw(glow, &plan.texture_images, strength).map(Arc::new)
    });
    Some(geometry)
}

// ------------------------------------------------------------ movieclip meshes

/// One form of an attached movieclip mesh (`spatialMeshes[frame]`).
#[derive(Clone, Debug, Default)]
pub struct ClipMesh {
    pub positions: Vec<f64>,
    pub indices: Vec<u32>,
    pub colors: Vec<[u8; 3]>,
    pub materials: Vec<u16>,
    /// `viewPositions`: four or eight complete position sets, or none.
    pub view_positions: Vec<Vec<f64>>,
    /// `viewTurns`, `viewPivot` and `viewTurnWeights`.
    pub view_turns: Option<Vec<f64>>,
    pub view_pivot: [f64; 3],
    pub view_turn_weights: Option<Vec<f64>>,
}

impl ClipMesh {
    /// Reads one mesh of `spatialMeshes`; `None` when it is not a valid indexed mesh.
    pub fn parse(mesh: &Value) -> Option<ClipMesh> {
        let positions = mesh.get("positions")?.numbers()?;
        let indices = mesh.get("indices")?.numbers()?;
        let materials = mesh.get("materials")?.numbers()?;
        let colors: Vec<[u8; 3]> = mesh.get("colors")?.elements()?.iter().filter_map(|c| c.numbers().filter(|c| c.len() == 3).map(|c| [c[0] as u8, c[1] as u8, c[2] as u8])).collect();
        let vertices = positions.len() / 3;
        if positions.len() % 3 != 0 || vertices < 3 || indices.len() % 3 != 0 || indices.is_empty() || materials.len() != indices.len() / 3 || colors.is_empty() {
            return None;
        }
        if indices.iter().any(|&i| i < 0.0 || i as usize >= vertices) || materials.iter().any(|&m| m < 0.0 || m as usize >= colors.len()) {
            return None;
        }
        let view_positions: Vec<Vec<f64>> = match mesh.get("viewPositions").and_then(Value::elements) {
            Some(views) => views.iter().map(|v| v.numbers().filter(|v| v.len() == positions.len())).collect::<Option<_>>()?,
            None => Vec::new(),
        };
        if !view_positions.is_empty() && ![4, 8].contains(&view_positions.len()) {
            return None;
        }
        let view_turns = mesh.get("viewTurns").and_then(Value::numbers).filter(|t| t.len() == view_positions.len() && !t.is_empty());
        let pivot = mesh.get("viewPivot").and_then(Value::numbers).filter(|p| p.len() == 3);
        if view_turns.is_some() && pivot.is_none() {
            return None;
        }
        let view_turn_weights = mesh.get("viewTurnWeights").and_then(Value::numbers).filter(|w| w.len() == vertices && view_turns.is_some());
        Some(ClipMesh {
            positions,
            indices: indices.into_iter().map(|i| i as u32).collect(),
            colors,
            materials: materials.into_iter().map(|m| m as u16).collect(),
            view_positions,
            view_turns,
            view_pivot: pivot.map_or([0.0; 3], |p| [p[0], p[1], p[2]]),
            view_turn_weights,
        })
    }
}

/// The spatial bone an attached mesh hangs from, and its figure's pose.
pub struct Attachment<'a> {
    pub frame: &'a SpatialFrame,
    /// `animationRotation(parent.fig, parent.obj)`.
    pub figure_angle: f64,
    pub root: [f64; 2],
    pub scale: f64,
    pub mirror: bool,
    pub camera: Option<Camera>,
}

/// The placement of an attached mesh (`buildMovieclipMeshSteps`).
pub struct ClipPose<'a> {
    /// The instance's root: the bone's start when attached to one.
    pub root: [f64; 2],
    /// The instance's own angle, used when no bone owns its orientation.
    pub angle: f64,
    pub scale: f64,
    pub mirror: bool,
    /// The clip's pivot.
    pub pivot: [f64; 2],
    pub attachment: Option<Attachment<'a>>,
    pub colors: Vec<[u8; 3]>,
}

/// `buildMovieclipMeshSteps`: an attached mesh evaluated through its bone's
/// frame (or placed flat by its own angle), with the same face and depth
/// contract as native surfaces.
pub fn evaluate_clip_mesh(mesh: &ClipMesh, pose: ClipPose<'_>) -> MeshGeometry {
    evaluate_clip_mesh_cancellable(mesh, pose, &|| false).expect("uncancelled clip mesh")
}

pub(crate) fn evaluate_clip_mesh_cancellable(mesh: &ClipMesh, pose: ClipPose<'_>, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<MeshGeometry> {
    if cancelled() { return None; }
    let attachment = pose.attachment.as_ref();
    let frame = attachment.map(|a| a.frame);
    let angle = attachment.map_or(pose.angle, |a| a.figure_angle);
    let (cs, sn) = (cos(angle), sin(angle));
    let scale = pose.scale;
    let flip = |mirrored: bool| if mirrored { -1.0 } else { 1.0 };
    let mirror = flip(pose.mirror) * flip(attachment.is_some_and(|a| a.mirror));
    let camera = attachment.and_then(|a| a.camera);
    let parent_scale = attachment.map_or(1.0, |a| a.scale);
    let ratio = if frame.is_some() && parent_scale.abs() > 1e-12 { scale / parent_scale } else { 0.0 };
    let n = mesh.positions.len() / 3;
    let (flip_y, parent_flip) = (flip(pose.mirror), flip(attachment.is_some_and(|a| a.mirror)));
    // Most attachments are affine: the bone is evaluated four times, not once per vertex.
    let affine = frame.filter(|f| !f.shape.is_some_and(|s| s.taper != 0.0 && !s.taper.is_nan())).map(|f| {
        let o = spatial_point(f, f.origin);
        let column = |i: usize| {
            let mut p = f.origin;
            p[i] += 1.0;
            let q = spatial_point(f, p);
            [q[0] - o[0], q[1] - o[1], q[2] - o[2]]
        };
        [o, column(0), column(1), column(2)]
    });
    // Art-directed views blend around the bone's heading, like view-corrected skin.
    let view = frame.filter(|_| !mesh.view_positions.is_empty()).map(|f| view_interpolation(f, mesh.view_positions.len()));
    let wrap = |a: f64| atan2(sin(a), cos(a));
    let turn = match (view, &mesh.view_turns) {
        (Some((index, next, blend, _, _, strength)), Some(turns)) => (turns[index] + wrap(turns[next] - turns[index]) * blend) * strength,
        _ => 0.0,
    };
    let pivot = mesh.view_pivot;
    let (mut tc, mut ts, mut weight) = (cos(turn), sin(turn), 1.0);
    let authored = |k: usize| -> f64 {
        let base = mesh.positions[k];
        let Some((index, next, blend, _, _, strength)) = view else { return base };
        let (from, to) = (&mesh.view_positions[index], &mesh.view_positions[next]);
        let target = from[k] + (to[k] - from[k]) * blend;
        base + (target - base) * strength
    };
    let near = camera.map_or(f64::INFINITY, |c| c.near());
    let mut positions = vec![0f32; n * 2];
    let mut depth = vec![0f32; n];
    let mut raw = vec![0f64; n * 3];
    for i in 0..n {
        if cancelled() { return None; }
        let at = i * 3;
        let (mut vx, vy, mut vz) = (authored(at), authored(at + 1), authored(at + 2));
        if turn != 0.0 && !turn.is_nan() {
            if let Some(weights) = &mesh.view_turn_weights
                && weights[i] != weight
            {
                weight = weights[i];
                tc = cos(turn * weight);
                ts = sin(turn * weight);
            }
            let (x, z) = (vx - pivot[0], vz - pivot[2]);
            vx = pivot[0] + x * tc + z * ts;
            vz = pivot[2] - x * ts + z * tc;
        }
        let (px, py, pz) = (vx - pose.pivot[0], (vy - pose.pivot[1]) * flip_y, vz);
        let (x, y, z);
        match (attachment, frame) {
            (Some(a), Some(f)) => {
                let [bx, by, bz] = match &affine {
                    Some(m) => [
                        m[0][0] + ratio * (px * m[1][0] + py * m[2][0] + pz * m[3][0]),
                        m[0][1] + ratio * (px * m[1][1] + py * m[2][1] + pz * m[3][1]),
                        m[0][2] + ratio * (px * m[1][2] + py * m[2][2] + pz * m[3][2]),
                    ],
                    None => spatial_point(f, [f.origin[0] + px * ratio, f.origin[1] + py * ratio, f.origin[2] + pz * ratio]),
                };
                x = a.root[0] + (bx * cs - by * parent_flip * sn) * parent_scale;
                y = a.root[1] + (bx * sn + by * parent_flip * cs) * parent_scale;
                z = bz * parent_scale;
            }
            _ => {
                x = pose.root[0] + (px * cs - py * sn) * scale;
                y = pose.root[1] + (px * sn + py * cs) * scale;
                z = pz * scale;
            }
        }
        raw[at] = x;
        raw[at + 1] = y;
        raw[at + 2] = z;
        match &camera {
            Some(camera) => {
                let d = camera.divisor(z);
                positions[i * 2] = (camera.root[0] + (x - camera.root[0]) / d) as f32;
                positions[i * 2 + 1] = (camera.root[1] + (y - camera.root[1]) / d) as f32;
                depth[i] = ((z + camera.lift) / (d * camera.scale)) as f32;
            }
            None => {
                positions[i * 2] = x as f32;
                positions[i * 2 + 1] = y as f32;
                depth[i] = (z / js_max(1e-12, scale.abs())) as f32;
            }
        }
    }
    let count = mesh.materials.len();
    let mut faces = Faces::new(positions, depth, count);
    for t in 0..count {
        if cancelled() { return None; }
        let (a, b, c) = (mesh.indices[t * 3] as usize, mesh.indices[t * 3 + 1] as usize, mesh.indices[t * 3 + 2] as usize);
        if raw[a * 3 + 2] <= near && raw[b * 3 + 2] <= near && raw[c * 3 + 2] <= near {
            // Closed meshes wind outward; screen coordinates have Y down.
            let p = &faces.positions;
            let (ax, ay) = (p[a * 2] as f64, p[a * 2 + 1] as f64);
            let area = (p[b * 2] as f64 - ax) * (p[c * 2 + 1] as f64 - ay) - (p[b * 2 + 1] as f64 - ay) * (p[c * 2] as f64 - ax);
            if area * mirror > 1e-10 {
                let z = (faces.depth[a] as f64 + faces.depth[b] as f64 + faces.depth[c] as f64) / 3.0;
                faces.push(a as u32, b as u32, c as u32, mesh.materials[t], z);
                faces.include(a);
                faces.include(b);
                faces.include(c);
            }
            continue;
        }
        let Some(camera) = &camera else { continue };
        let clipped = clip_near(&raw, [a, b, c], near);
        if clipped.len() < 3 {
            continue;
        }
        let projected: Vec<[f64; 3]> = clipped
            .iter()
            .map(|&[x, y, z]| {
                let d = camera.divisor(z);
                [camera.root[0] + (x - camera.root[0]) / d, camera.root[1] + (y - camera.root[1]) / d, camera.depth(z, d) / camera.scale]
            })
            .collect();
        let (p0, p1, p2) = (projected[0], projected[1], projected[2]);
        if ((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0])) * mirror <= 1e-10 {
            continue;
        }
        let ids: Vec<u32> = projected.iter().map(|&[x, y, d]| faces.vertex(x, y, d, 1.0)).collect();
        let value = projected.iter().fold(0.0, |s, p| s + p[2]) / projected.len() as f64;
        for i in 1..ids.len() - 1 {
            faces.push(ids[0], ids[i], ids[i + 1], mesh.materials[t], value);
        }
    }
    if cancelled() { None } else { Some(faces.finish(pose.colors)) }
}

/// Shares one evaluated mesh between the scene and its items.
pub type SharedMesh = Arc<MeshGeometry>;

/// Whether a document (or a movieclip in it) uses 3D: a figure mesh, a one-sided
/// surface, an attached movieclip mesh or a pose with `_stykSpatial`.
pub fn document_has_3d(doc: &crate::doc::Document) -> bool {
    let poses = doc.keyframes.iter().chain(doc.frame_sources.values()).any(|frame| frame.objects.iter().any(|o| o.spatial.is_some()));
    poses
        || doc.figures.iter().any(|f| {
            f.mesh.is_some() || f.polyfills.iter().any(|p| p.surface.is_some()) || f.movieclip.as_ref().is_some_and(|clip| clip.meshes.is_some() || document_has_3d(&clip.document))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mesh(z: &[f32]) -> MeshGeometry {
        MeshGeometry {
            triangles: (0..z.len() as u32 * 3).collect(),
            materials: (0..z.len() as u16).collect(),
            z: z.to_vec(),
            z_min: z.iter().copied().fold(f32::INFINITY, f32::min),
            z_max: z.iter().copied().fold(f32::NEG_INFINITY, f32::max),
            ..Default::default()
        }
    }

    /// A bone frame: turn by `q`, then move by `t` (its dual part ½·(t, 0)·q), origin at zero along Y.
    fn frame(q: [f64; 4], t: [f64; 3], stretch: f64) -> crate::rig::SpatialFrame {
        let dual = crate::rig::quat_multiply([t[0], t[1], t[2], 0.0], q).map(|v| v / 2.0);
        crate::rig::SpatialFrame { q, t, dual, axis: [0.0, 1.0, 0.0], stretch, rest_length: 40.0, ..Default::default() }
    }

    fn about_y(angle: f64) -> [f64; 4] {
        [0.0, (angle / 2.0).sin(), 0.0, (angle / 2.0).cos()]
    }

    /// One point bound to two bones with `weight` and 1 − weight.
    fn shared(frames: [crate::rig::SpatialFrame; 2], weight: f64, point: [f64; 3], linear: bool) -> [f64; 3] {
        let plan = MeshPlan { counts: vec![2], slots: vec![0, 1, 0, 0], weights: vec![weight, 1.0 - weight, 0.0, 0.0], linear, ..Default::default() };
        blended(&plan, &frames.map(|f| Bone::of(&f, 0)), 0, point)
    }

    /// A strip bent round the Y axis (three columns at -60, 0 and 60 degrees, two rows), one bone, seen from the front.
    fn bent_strip(toon: Option<ToonPlan>, reversed: bool) -> MeshGeometry {
        bent_strip_swung(toon, reversed, None)
    }

    /// [`bent_strip`] seen through a camera swung around the stage.
    fn bent_strip_swung(toon: Option<ToonPlan>, reversed: bool, swing: Option<crate::parallax::Swing>) -> MeshGeometry {
        bent_strip_with(toon, reversed, swing, Vec::new())
    }

    /// [`bent_strip`] with ink lines.
    fn bent_strip_with(toon: Option<ToonPlan>, reversed: bool, swing: Option<crate::parallax::Swing>, ink: Vec<InkLine>) -> MeshGeometry {
        let column = |degrees: f64| {
            let a = degrees.to_radians();
            [a.sin() * 10.0, a.cos() * 10.0]
        };
        let mut positions = Vec::new();
        for y in [0.0, 10.0] {
            for degrees in [-60.0, 0.0, 60.0] {
                let [x, z] = column(degrees);
                positions.extend([x, y, z]);
            }
        }
        let mut indices = vec![0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4];
        if reversed {
            indices.chunks_mut(3).for_each(|t| t.swap(1, 2));
        }
        let plan = MeshPlan {
            vertices: 6,
            triangles: 4,
            positions,
            slots: vec![0; 24],
            weights: (0..24).map(|i| if i % 4 == 0 { 1.0 } else { 0.0 }).collect(),
            counts: vec![1; 6],
            bones: vec![0],
            indices,
            materials: vec![0; 4],
            palette: vec![[200, 100, 50]],
            basis: [0, 1, 2],
            view_slot: vec![u32::MAX; 6],
            toon,
            ink,
            ..Default::default()
        };
        let identity = frame([0.0, 0.0, 0.0, 1.0], [0.0; 3], 1.0);
        let joint = |i: u32| Some(match i { 0 => [0.0, 0.0], 1 => [1.0, 0.0], _ => [0.0, 1.0] });
        evaluate_mesh(&plan, &|_| Some(identity), MeshContext { root: [0.0, 0.0], scale: 1.0, figure_angle: 0.0, mirror: false, camera: None, joint: &joint, colors: vec![[200, 100, 50]], face: None, bend: 1.0, squash: None, swing, time: 0.0, puffs: None, cloth: None, surge: None, keep_points: false, shadows: None, casts: true, before: None, remember: false }).unwrap()
    }

    #[test]
    fn a_camera_swung_around_the_stage_turns_a_3d_figure_about_its_root() {
        let reversed = bent_strip(None, false).materials.is_empty();
        let swung = |swing: f64, tilt: f64| {
            let camera = crate::doc::Camera { is_default: false, swing, tilt, ..crate::doc::Camera::default() };
            bent_strip_swung(None, reversed, camera.swung())
        };
        let still = bent_strip(None, reversed);
        assert_eq!(swung(0.0, 0.0).positions, still.positions, "no swing, no change");
        // The middle column's bottom point faces the viewer (z = 10). Swung 30° to the right, the camera sees it 5 to the left;
        // the column at 60° (x = 10 sin 60°) comes round toward the middle.
        let right = swung(30.0, 0.0);
        let at = |mesh: &MeshGeometry, v: usize| [mesh.positions[v * 2] as f64, mesh.positions[v * 2 + 1] as f64];
        assert!((at(&right, 1)[0] + 5.0).abs() < 1e-4, "{:?}", at(&right, 1));
        assert!(at(&right, 2)[0] < at(&still, 2)[0], "the right side turns toward the middle");
        assert!((at(&right, 4)[1] - 10.0).abs() < 1e-4, "heights stay as they are");
        // Swung up over the stage by 30°, looking down: the front point drops by 10 sin 30°, and the strip's height shrinks.
        let over = swung(0.0, 30.0);
        assert!((at(&over, 1)[1] - 5.0).abs() < 1e-4, "{:?}", at(&over, 1));
        assert!((at(&over, 4)[1] - at(&over, 1)[1] - 10.0 * 30f64.to_radians().cos()).abs() < 1e-4);
    }

    #[test]
    fn toon_faces_turned_from_the_light_take_its_shadow_cut_along_a_shared_edge() {
        // Whichever winding the strip shows from the front.
        let reversed = bent_strip(None, false).materials.is_empty();
        assert!(!bent_strip(None, reversed).materials.is_empty(), "one winding shows");
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], ..Default::default() };
        let shaded = bent_strip(Some(toon.clone()), reversed);
        assert_eq!(shaded.colors, vec![[200, 100, 50], shadow_color([200, 100, 50], 0.35, None)]);
        assert_eq!(shaded.shadow, Some((1, 0.35)));
        assert!(shaded.materials.contains(&0) && shaded.materials.contains(&1), "lit and shadow faces: {:?}", shaded.materials);
        // Faces that straddle the cut-off are cut along it, at points neighbouring faces share: no cracks.
        let added = shaded.positions.len() / 2 - 6;
        assert!(added > 0, "the shadow edge cuts faces");
        for cut in 6..6 + added {
            let uses = shaded.triangles.iter().filter(|&&v| v as usize == cut).count();
            assert!(uses >= 2, "cut point {cut} is shared ({uses})");
        }
        // Flat triangles (an outline) keep their colour.
        let flat = bent_strip(Some(ToonPlan { flat: vec![true; 4], ..toon.clone() }), reversed);
        assert!(flat.materials.iter().all(|&m| m == 0));
        assert_eq!(shadow_color([200, 100, 50], 0.35, None), [130, 68, 40], "as StykNowdz rounds it");
        // A shadow colour picked: the same faces in shadow, each colour multiplied by it, and textures by it too.
        let tinted = bent_strip(Some(ToonPlan { shade: Some([170, 150, 210]), ..toon.clone() }), reversed);
        assert_eq!(tinted.materials, shaded.materials, "the shadow falls where it did");
        assert_eq!(tinted.colors, vec![[200, 100, 50], [133, 59, 41]], "200·170/255, 100·150/255, 50·210/255, rounded as StykNowdz does");
        assert_eq!(tinted.shadow, Some((1, styk_draw::toon_shade_code([170, 150, 210]))));
        assert_eq!(styk_draw::toon_shade(tinted.shadow.unwrap().1), [170.0 / 255.0, 150.0 / 255.0, 210.0 / 255.0]);
        assert_eq!(shadow_color([255, 255, 255], 0.9, Some([12, 34, 56])), [12, 34, 56], "white in shadow is the colour picked, whatever the strength");
    }

    /// The strip's screen area, face by face (absolute).
    fn drawn_area(mesh: &MeshGeometry) -> f64 {
        mesh.triangles.chunks(3).map(|t| {
            let at = |v: u32| [mesh.positions[v as usize * 2] as f64, mesh.positions[v as usize * 2 + 1] as f64];
            let (a, b, c) = (at(t[0]), at(t[1]), at(t[2]));
            ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0
        }).sum()
    }

    #[test]
    fn a_deep_shadow_cuts_faces_into_three_bands_without_gaps_or_overlaps() {
        let reversed = bent_strip(None, false).materials.is_empty();
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], deep: Some(-0.3), ..Default::default() };
        let deep = bent_strip(Some(toon.clone()), reversed);
        // Colours: the palette, its shadows, then their deep shadows (the shadow of the shadow).
        let base = [200, 100, 50];
        let shadow = shadow_color(base, 0.35, None);
        assert_eq!(deep.colors, vec![base, shadow, shadow_color(shadow, 0.35, None)]);
        assert_eq!(deep.shadow, Some((1, 0.35)));
        assert_eq!(deep.tone(crate::toon::Tone::Deep), Some((2, styk_draw::toon_shade_code(shadow_color(shadow_color([255, 255, 255], 0.35, None), 0.35, None)))));
        // The left column's smooth normal turns from the light (-0.5): deep; the middle's faces across it (0): lit. The faces between
        // are cut along both lines, so all three bands show.
        for band in 0..3u16 {
            assert!(deep.materials.contains(&band), "band {band}: {:?}", deep.materials);
        }
        // Cut, not overlapped or holed: the same area as the strip drawn plain, and every cut point shared.
        let plain = bent_strip(None, reversed);
        assert!((drawn_area(&deep) - drawn_area(&plain)).abs() < drawn_area(&plain) * 1e-6, "{} vs {}", drawn_area(&deep), drawn_area(&plain));
        for cut in 6..deep.positions.len() / 2 {
            let uses = deep.triangles.iter().filter(|&&v| v as usize == cut).count();
            assert!(uses >= 2, "cut point {cut} is shared ({uses})");
        }
        // Without a deep shadow, the faces are exactly as before; a deep cut-off above the shadow's is ignored.
        let shaded = bent_strip(Some(ToonPlan { deep: None, ..toon.clone() }), reversed);
        assert_eq!(shaded.tone(crate::toon::Tone::Deep), None);
        assert_eq!((shaded.colors.len(), shaded.materials.iter().max()), (2, Some(&1)));
        let mesh = styk_doc::json::parse(br#"{"toon":{"light":[0,0,1],"threshold":0,"strength":0.35,"deep":0.2}}"#).unwrap();
        assert_eq!(ToonPlan::compile(&mesh, 2, 0, &|_| None).unwrap().deep, None, "above the shadow's cut-off");
        let mesh = styk_doc::json::parse(br#"{"toon":{"light":[0,0,1],"threshold":0,"strength":0.35,"deep":-0.4}}"#).unwrap();
        assert_eq!(ToonPlan::compile(&mesh, 2, 0, &|_| None).unwrap().deep, Some(-0.4));
        // A picked shadow colour: the deep shadow multiplies by it twice.
        let tinted = bent_strip(Some(ToonPlan { shade: Some([170, 150, 210]), ..toon }), reversed);
        assert_eq!(tinted.colors[2], shadow_color(shadow_color(base, 0.35, Some([170, 150, 210])), 0.35, Some([170, 150, 210])));
        assert_eq!(tinted.materials, deep.materials, "the bands fall where they did");
    }

    #[test]
    fn a_rim_light_brightens_lit_faces_near_the_outline() {
        let reversed = bent_strip(None, false).materials.is_empty();
        // Columns' smooth normals: left 30° from the viewer and turned from the light, middle facing the viewer, right 30°
        // from it toward the light. A rim past 0.9 of the way toward the viewer takes the right column only (lit, 0.87).
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], rim: Some(0.9), ..Default::default() };
        let rimmed = bent_strip(Some(toon.clone()), reversed);
        let base = [200, 100, 50];
        assert_eq!(rimmed.colors, vec![base, shadow_color(base, 0.35, None), rim_color(base)]);
        assert_eq!(rim_color(base), [225, 170, 142], "45% of the way to white, rounded as StykNowdz does");
        assert_eq!(rimmed.tone(crate::toon::Tone::Rim), Some((2, styk_draw::toon_rim_code(0.45))));
        for band in [0, 1, 2] {
            assert!(rimmed.materials.contains(&band), "band {band}: {:?}", rimmed.materials);
        }
        let plain = bent_strip(None, reversed);
        assert!((drawn_area(&rimmed) - drawn_area(&plain)).abs() < drawn_area(&plain) * 1e-6);
        for cut in 6..rimmed.positions.len() / 2 {
            assert!(rimmed.triangles.iter().filter(|&&v| v as usize == cut).count() >= 2, "cut point {cut} is shared");
        }
        // With a deep shadow too: four bands, the rim's colours after the deep shadow's.
        let both = bent_strip(Some(ToonPlan { deep: Some(-0.3), ..toon.clone() }), reversed);
        assert_eq!(both.colors.len(), 4);
        assert_eq!(both.colors[3], rim_color(base));
        assert_eq!((both.tone(crate::toon::Tone::Deep).map(|d| d.0), both.tone(crate::toon::Tone::Rim).map(|r| r.0)), (Some(2), Some(3)));
        for band in 0..4 {
            assert!(both.materials.contains(&band), "band {band}: {:?}", both.materials);
        }
        assert!((drawn_area(&both) - drawn_area(&plain)).abs() < drawn_area(&plain) * 1e-6);
        // A rim cut-off outside 0..1 is ignored.
        let mesh = styk_doc::json::parse(br#"{"toon":{"light":[0,0,1],"threshold":0,"strength":0.35,"rim":1.5}}"#).unwrap();
        assert_eq!(ToonPlan::compile(&mesh, 2, 0, &|_| None).unwrap().rim, None);
        let mesh = styk_doc::json::parse(br#"{"toon":{"light":[0,0,1],"threshold":0,"strength":0.35,"rim":0.3}}"#).unwrap();
        assert_eq!(ToonPlan::compile(&mesh, 2, 0, &|_| None).unwrap().rim, Some(0.3));
    }

    /// How these shadows cut a whole face.
    fn cut_by(falling: &[crate::cast::Print]) -> Cut {
        Cut::of(&crate::cast::whole(), falling, &mut Default::default())
    }

    /// Where a second line crosses inside a face (from one cut to another), the point is the face's own, at the place its
    /// weights on the corners say, and the parts still cover the face exactly.
    #[test]
    fn a_cut_inside_a_face_lies_where_its_weights_say() {
        let mut faces = Faces::new(vec![0.0, 0.0, 10.0, 0.0, 0.0, 10.0], vec![0.1, 0.2, 0.3], 1);
        let (mut cut_from, mut inside, mut shared) = (FastMap::default(), FastMap::default(), crate::recast::EdgeCuts::default());
        let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut shared, corners: [0, 1, 2], place: None };
        let whole = vec![(0, [1.0, 0.0, 0.0]), (1, [0.0, 1.0, 0.0]), (2, [0.0, 0.0, 1.0])];
        // Corner 2 is in shadow; the rim line runs from the middle of one shadow cut to the other.
        let (lit, dark) = cutter.split(&whole, [1.0, 1.0, -1.0], 0);
        let (rimmed, plain) = cutter.split(&lit, [1.0, -1.0, 0.5], 5);
        assert_eq!(inside.len(), 1, "one cut inside the face");
        let (&at, w) = inside.iter().next().unwrap();
        assert!((w.iter().sum::<f64>() - 1.0).abs() < 1e-12);
        let place = |v: u32| [faces.positions[v as usize * 2] as f64, faces.positions[v as usize * 2 + 1] as f64];
        let expected = [w[0] * 0.0 + w[1] * 10.0 + w[2] * 0.0, w[0] * 0.0 + w[1] * 0.0 + w[2] * 10.0];
        assert!((place(at)[0] - expected[0]).abs() < 1e-4 && (place(at)[1] - expected[1]).abs() < 1e-4, "{:?} vs {expected:?}", place(at));
        let area = |polygon: &[crate::toon::BandPoint]| {
            (0..polygon.len()).map(|i| {
                let (p, q) = (place(polygon[i].0), place(polygon[(i + 1) % polygon.len()].0));
                p[0] * q[1] - q[0] * p[1]
            }).sum::<f64>().abs() / 2.0
        };
        assert!((area(&rimmed) + area(&plain) + area(&dark) - 50.0).abs() < 1e-3, "{} {} {}", area(&rimmed), area(&plain), area(&dark));
        assert!(area(&rimmed) > 0.0 && area(&plain) > 0.0);
        // Cuts on the face's edges are kept for the face beyond: one per edge and line crossed.
        assert_eq!(shared.made(), 3, "{shared:?}");
    }

    #[test]
    fn a_soft_edge_steps_from_lit_to_shadow_without_gaps() {
        let reversed = bent_strip(None, false).materials.is_empty();
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], soft: Some(0.6), ..Default::default() };
        let soft = bent_strip(Some(toon.clone()), reversed);
        // The palette, its shadows, then the three steps: a quarter, half and three quarters of the way to the shadow.
        let base = [200, 100, 50];
        let shadow = shadow_color(base, 0.35, None);
        assert_eq!(soft.colors, vec![base, shadow, crate::toon::soft_color(base, shadow, 0.25), crate::toon::soft_color(base, shadow, 0.5), crate::toon::soft_color(base, shadow, 0.75)]);
        assert_eq!(soft.tone(crate::toon::Tone::Soft(0)).map(|t| t.0), Some(2));
        // Lightness runs from -0.5 (left) to 0.5 (right): every step shows.
        for band in 0..5u16 {
            assert!(soft.materials.contains(&band), "band {band}: {:?}", soft.materials);
        }
        let plain = bent_strip(None, reversed);
        assert!((drawn_area(&soft) - drawn_area(&plain)).abs() < drawn_area(&plain) * 1e-6);
        for cut in 6..soft.positions.len() / 2 {
            assert!(soft.triangles.iter().filter(|&&v| v as usize == cut).count() >= 2, "cut point {cut} is shared");
        }
    }

    #[test]
    fn a_shine_glints_on_shiny_faces_turned_toward_the_light_and_the_viewer() {
        let reversed = bent_strip(None, false).materials.is_empty();
        // Halfway between the light (+x) and the viewer (+z) is 45°: the right column (30° from the viewer toward the light)
        // turns 0.97 of the way to it, the middle 0.71.
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], shine: Some(0.9), shiny: vec![true; 4], ..Default::default() };
        let shiny = bent_strip(Some(toon.clone()), reversed);
        let base = [200, 100, 50];
        assert_eq!(shiny.colors[2], crate::toon::shine_color(base));
        assert!(shiny.materials.contains(&2) && shiny.materials.contains(&0) && shiny.materials.contains(&1), "{:?}", shiny.materials);
        assert_eq!(shiny.tone(crate::toon::Tone::Shine), Some((2, styk_draw::toon_rim_code(0.75))));
        let dull = bent_strip(Some(ToonPlan { shiny: vec![false; 4], ..toon }), reversed);
        assert!(!dull.materials.contains(&2), "only shiny faces glint");
    }

    #[test]
    fn painted_shadow_and_a_keyed_light_change_where_the_shadow_falls() {
        let reversed = bent_strip(None, false).materials.is_empty();
        let toon = ToonPlan { light: [1.0, 0.0, 0.0], threshold: 0.0, strength: 0.35, flat: vec![false; 4], ..Default::default() };
        let plain = bent_strip(Some(toon.clone()), reversed);
        // The right column painted into shadow: all of the strip but the middle's lit edge is in shadow.
        let painted = bent_strip(Some(ToonPlan { paint: Some(vec![0.0, 0.0, -1.0, 0.0, 0.0, -1.0]), ..toon.clone() }), reversed);
        let lit_area = |g: &MeshGeometry| g.triangles.chunks(3).zip(&g.materials).filter(|&(_, &m)| m == 0).map(|(t, _)| {
            let at = |v: u32| [g.positions[v as usize * 2] as f64, g.positions[v as usize * 2 + 1] as f64];
            let (a, b, c) = (at(t[0]), at(t[1]), at(t[2]));
            ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0
        }).sum::<f64>();
        assert!(lit_area(&painted) < lit_area(&plain) * 0.6, "{} vs {}", lit_area(&painted), lit_area(&plain));
        // A keyed light at rest is the model's: from the right (90°), as the plain light here.
        let keyed = bent_strip(Some(ToonPlan { control: Some(crate::toon::LightControl { index: 0, turn: 90.0, height: 0.0 }), ..toon.clone() }), reversed);
        assert_eq!(keyed.materials, plain.materials);
        // From the left instead: the other side lit.
        let left = bent_strip(Some(ToonPlan { control: Some(crate::toon::LightControl { index: 0, turn: -90.0, height: 0.0 }), ..toon }), reversed);
        assert_ne!(left.materials, plain.materials);
        assert!((lit_area(&left) - lit_area(&plain)).abs() < lit_area(&plain) * 1e-6, "mirror images light as much");
    }

    #[test]
    fn an_ink_line_draws_along_its_edge_a_hair_in_front_where_a_face_beside_it_shows() {
        let reversed = bent_strip(None, false).materials.is_empty();
        let line = InkLine { a: 1, b: 4, color: 0, half: 0.5, faces: [0, 3] };
        let inked = bent_strip_with(None, reversed, None, vec![line]);
        let plain = bent_strip(None, reversed);
        assert_eq!(inked.materials.len(), plain.materials.len() + 2, "a band of two triangles");
        let band = &inked.triangles[inked.triangles.len() - 6..];
        let (lo, hi) = (plain.depth.iter().copied().fold(f32::INFINITY, f32::min), plain.depth.iter().copied().fold(f32::NEG_INFINITY, f32::max));
        for &v in band {
            assert!(inked.depth[v as usize] > plain.depth[1].min(plain.depth[4]), "nearer than the surface");
            assert!(inked.depth[v as usize] <= hi + (hi - lo) * 0.01);
        }
        // Its width: one figure unit across, about the edge.
        let xs: Vec<f32> = band.iter().map(|&v| inked.positions[v as usize * 2]).collect();
        let (left, right) = (xs.iter().copied().fold(f32::INFINITY, f32::min), xs.iter().copied().fold(f32::NEG_INFINITY, f32::max));
        assert!(((right - left) - 1.0).abs() < 1e-4 && ((left + right) / 2.0 - plain.positions[2]).abs() < 1e-4, "{left} {right}");
        // Wound as the faces that show: the same turn as theirs.
        let turn = |g: &MeshGeometry, t: &[u32]| {
            let at = |v: u32| [g.positions[v as usize * 2] as f64, g.positions[v as usize * 2 + 1] as f64];
            let (a, b, c) = (at(t[0]), at(t[1]), at(t[2]));
            ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).signum()
        };
        assert_eq!(turn(&inked, &band[..3]), turn(&plain, &plain.triangles[..3]));
        // Beside no face that shows, no line.
        let hidden = bent_strip_with(None, reversed, None, vec![InkLine { faces: [u32::MAX, u32::MAX], ..line }]);
        assert_eq!(hidden.materials.len(), plain.materials.len());
        // Compiled from `ink`: the triangles beside an edge found; a line on no edge, or a bad one, dropped.
        let indices = [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4];
        let lines = InkLine::compile(&[1.0, 4.0, 0.0, 0.5, 0.0, 5.0, 0.0, 0.5, 3.0, 3.0, 0.0, 0.5, 1.0, 2.0, 7.0, 0.5], &indices, 6, 1);
        assert_eq!(lines, vec![line]);
    }

    #[test]
    fn a_face_casts_no_shadow_on_its_own_back() {
        // An open part's face (0, 1, 2) and its back (3, 5, 4): the same place, turned round, on points of their own, which a
        // pose may put a hair behind it.
        let points = vec![0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 1e-9, 10.0, 0.0, 1e-9, 0.0, 10.0, 1e-9];
        let indices = [0, 1, 2, 3, 5, 4];
        let plain = ToonPlan { threshold: 0.0, flat: vec![false; 2], casts: vec![true, false], ..Default::default() };
        let light = [0.3, 0.2, -1.0];
        let without = crate::toon::Casters::of(&plain, &indices, &points, light).expect("the face casts");
        assert_eq!(without.on(1, [3, 5, 4], &points, &mut Vec::new()).len(), 1, "without twins the face shades its back");
        // With the back's points twinned to the face's, they count as the same corners: no shadow.
        let twinned = ToonPlan { twin: vec![0, 1, 2, 0, 1, 2], ..plain };
        let with = crate::toon::Casters::of(&twinned, &indices, &points, light).expect("the face casts");
        assert!(with.on(1, [3, 5, 4], &points, &mut Vec::new()).is_empty());
    }

    #[test]
    fn a_cast_shadow_falls_on_the_faces_behind_a_casting_triangle() {
        // A receiver on z = 0 facing the viewer and a small caster above it at z = 1, lit from the viewer's side.
        let points = vec![0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 10.0, 0.0, 1.0, 1.0, 1.0, 3.0, 1.0, 1.0, 1.0, 3.0, 1.0];
        let toon = ToonPlan { threshold: 0.0, flat: vec![false; 2], casts: vec![false, true], ..Default::default() };
        let indices = [0, 1, 2, 3, 4, 5];
        let casters = crate::toon::Casters::of(&toon, &indices, &points, [0.0, 0.0, 1.0]).expect("one caster");
        let falling = casters.on(0, [0, 1, 2], &points, &mut Vec::new());
        assert_eq!(falling.len(), 1);
        assert!(casters.on(1, [3, 4, 5], &points, &mut Vec::new()).is_empty(), "not on itself");
        let positions: Vec<f32> = points.chunks(3).flat_map(|p| [p[0] as f32, p[1] as f32]).collect();
        let mut faces = Faces::new(positions, vec![0.0, 0.0, 0.0, 1.0, 1.0, 1.0], 2);
        let (mut cut_from, mut inside, mut shared) = (FastMap::default(), FastMap::default(), crate::recast::EdgeCuts::default());
        let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut shared, corners: [0, 1, 2], place: None };
        let values = crate::toon::Lightness { light: vec![1.0; 6], rim: None, shine: None };
        let parts = cutter.tones(&crate::cast::whole(), &toon, &values, false, false, &cut_by(&falling));
        let place = |v: u32| [faces.positions[v as usize * 2] as f64, faces.positions[v as usize * 2 + 1] as f64];
        let area = |polygon: &[crate::toon::BandPoint]| (0..polygon.len()).map(|i| {
            let (p, q) = (place(polygon[i].0), place(polygon[(i + 1) % polygon.len()].0));
            p[0] * q[1] - q[0] * p[1]
        }).sum::<f64>().abs() / 2.0;
        let shadowed: f64 = parts.iter().filter(|(_, tone)| *tone == crate::toon::Tone::Shadow).map(|(p, _)| area(p)).sum();
        let lit: f64 = parts.iter().filter(|(_, tone)| *tone == crate::toon::Tone::Lit).map(|(p, _)| area(p)).sum();
        assert!((shadowed - 2.0).abs() < 1e-6, "the caster's own size, straight below it: {shadowed}");
        assert!((lit + shadowed - 50.0).abs() < 1e-6);
        // From behind the receiver, the caster's shadow falls away from it.
        let behind = crate::toon::Casters::of(&toon, &indices, &points, [0.0, 0.0, -1.0]).unwrap();
        let falling = behind.on(0, [0, 1, 2], &points, &mut Vec::new());
        let mut faces = Faces::new(points.chunks(3).flat_map(|p| [p[0] as f32, p[1] as f32]).collect(), vec![0.0; 6], 2);
        let (mut cut_from, mut inside, mut shared) = (FastMap::default(), FastMap::default(), crate::recast::EdgeCuts::default());
        let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut shared, corners: [0, 1, 2], place: None };
        assert!(cutter.tones(&crate::cast::whole(), &toon, &values, false, false, &cut_by(&falling)).iter().all(|(_, tone)| *tone == crate::toon::Tone::Lit));
        // Shadows off on both (a face picture, a bang of flat paint): the caster still casts, and the receiver takes
        // its shadow, evenly lit everywhere else, even where it turns from the light.
        let flat = ToonPlan { flat: vec![true; 2], ..toon.clone() };
        let casters = crate::toon::Casters::of(&flat, &indices, &points, [0.0, 0.0, 1.0]).expect("a part with Shadows off casts");
        let falling = casters.on(0, [0, 1, 2], &points, &mut Vec::new());
        let mut faces = Faces::new(points.chunks(3).flat_map(|p| [p[0] as f32, p[1] as f32]).collect(), vec![0.0; 6], 2);
        let (mut cut_from, mut inside, mut shared) = (FastMap::default(), FastMap::default(), crate::recast::EdgeCuts::default());
        let mut cutter = crate::toon::BandCuts { faces: &mut faces, cut_from: &mut cut_from, inside: &mut inside, shared: &mut shared, corners: [0, 1, 2], place: None };
        let turned = crate::toon::Lightness { light: vec![-1.0; 6], rim: Some(vec![1.0; 6]), shine: None };
        let parts = cutter.tones(&crate::cast::whole(), &flat, &turned, false, true, &cut_by(&falling));
        let place = |v: u32| [faces.positions[v as usize * 2] as f64, faces.positions[v as usize * 2 + 1] as f64];
        let area = |polygon: &[crate::toon::BandPoint]| (0..polygon.len()).map(|i| {
            let (p, q) = (place(polygon[i].0), place(polygon[(i + 1) % polygon.len()].0));
            p[0] * q[1] - q[0] * p[1]
        }).sum::<f64>().abs() / 2.0;
        let of = |want: crate::toon::Tone| parts.iter().filter(|(_, tone)| *tone == want).map(|(p, _)| area(p)).sum::<f64>();
        assert!((of(crate::toon::Tone::Shadow) - 2.0).abs() < 1e-6, "the cast shadow");
        assert!((of(crate::toon::Tone::Lit) - 48.0).abs() < 1e-6, "lit everywhere else, with no shadow side, rim or deep");
        assert!(parts.iter().all(|(_, tone)| matches!(tone, crate::toon::Tone::Lit | crate::toon::Tone::Shadow)));
    }

    #[test]
    fn a_toon_plan_reads_which_groups_are_outline_shells() {
        // Outline shells are never shaded, so the stage spends no cast-shadow search on them.
        let mesh = styk_doc::json::parse(br#"{"groups":[{"start":0,"count":1},{"start":1,"count":2}],"toon":{"light":[0,0,1],"threshold":0,"strength":0.35,"casts":[0],"shells":[1]}}"#).unwrap();
        let plan = ToonPlan::compile(&mesh, 3, 0, &|_| None).unwrap();
        assert_eq!(plan.shells, vec![false, true, true]);
        assert_eq!(plan.casts, vec![true, false, false]);
        let none = styk_doc::json::parse(br#"{"toon":{"light":[0,0,1],"threshold":0,"strength":0.35}}"#).unwrap();
        assert!(ToonPlan::compile(&none, 3, 0, &|_| None).unwrap().shells.is_empty());
    }

    #[test]
    fn a_toon_plan_reads_the_shadow_colour_picked_and_ignores_a_bad_one() {
        let plan = |toon: &str| {
            let mesh = styk_doc::json::parse(format!(r#"{{"toon":{toon}}}"#).as_bytes()).unwrap();
            ToonPlan::compile(&mesh, 2, 0, &|_| None).unwrap()
        };
        let base = r#""light":[0,0,1],"threshold":0,"strength":0.35"#;
        assert_eq!(plan(&format!("{{{base}}}")).shade, None, "Auto");
        assert_eq!(plan(&format!("{{{base}}}")).shade_number(), 0.35);
        assert_eq!(plan(&format!(r#"{{{base},"shade":[170,150,210]}}"#)).shade, Some([170, 150, 210]));
        for bad in ["[170,150]", "[170,150,256]", "[170,150,-1]", "[170,150.5,0]", r#""purple""#] {
            assert_eq!(plan(&format!(r#"{{{base},"shade":{bad}}}"#)).shade, None, "{bad}");
        }
    }

    #[test]
    fn a_stretched_limb_twisted_between_two_bones_keeps_its_thickness() {
        // Two bones along Y, both stretched 1.5 times, the second twisted 170 degrees about the limb. A point shared half
        // and half sits 10 units off the axis: dual quaternions keep it there, stretched along the limb.
        let frames = [frame(about_y(0.0), [0.0; 3], 1.5), frame(about_y(170f64.to_radians()), [0.0; 3], 1.5)];
        let point = shared(frames, 0.5, [10.0, 20.0, 0.0], false);
        assert!((point[0].hypot(point[2]) - 10.0).abs() < 1e-9, "{point:?}");
        assert!((point[1] - 30.0).abs() < 1e-9, "{point:?}");
        // A skinned joint bound the same way (rig.rs) too.
        let joint = crate::rig::skin_point([10.0, 20.0, 0.0], &[(1, 0.5), (2, 0.5)], None, &|id| Some(frames[id as usize - 1])).unwrap();
        assert!((joint[0].hypot(joint[2]) - 10.0).abs() < 1e-9 && (joint[1] - 30.0).abs() < 1e-9, "{joint:?}");
    }

    #[test]
    fn preserve_volume_off_averages_where_each_bone_puts_the_point_and_pinches() {
        let frames = [frame(about_y(0.0), [0.0; 3], 1.0), frame(about_y(170f64.to_radians()), [0.0; 3], 1.0)];
        let linear = shared(frames, 0.5, [10.0, 20.0, 0.0], true);
        let a = Bone::of(&frames[0], 0).point([10.0, 20.0, 0.0]);
        let b = Bone::of(&frames[1], 0).point([10.0, 20.0, 0.0]);
        assert_eq!(linear, [(a[0] * 0.5 + b[0] * 0.5) / 1.0, (a[1] * 0.5 + b[1] * 0.5) / 1.0, (a[2] * 0.5 + b[2] * 0.5) / 1.0]);
        assert!(linear[0].hypot(linear[2]) < 1.0, "the linear blend pulls it to the axis ({linear:?})");
        let kept = shared(frames, 0.5, [10.0, 20.0, 0.0], false);
        assert!((kept[0].hypot(kept[2]) - 10.0).abs() < 1e-9);
    }

    #[test]
    fn a_hidden_swap_choice_shrinks_points_it_shares() {
        let mut hidden = frame(about_y(0.0), [0.0; 3], 1.0);
        hidden.choice_scale = Some(0.0);
        let point = shared([hidden, frame(about_y(0.0), [0.0; 3], 1.0)], 0.5, [10.0, 20.0, 0.0], false);
        assert!(point.iter().zip([5.0, 10.0, 0.0]).all(|(a, b)| (a - b).abs() < 1e-12), "{point:?}");
    }

    #[test]
    fn mesh_points_skin_exactly_like_skinned_joints_with_stretch_scale_and_shape() {
        // StykNowdz tests/spatial-mesh-skinning.test.mjs: the same frames move a mesh point and a joint bound alike.
        let mut seed: u32 = 991;
        let mut random = move || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed as f64 / 4294967296.0
        };
        for sample in 0..120 {
            let kind = sample % 4;
            let mut frames = [0, 1].map(|_| {
                let q = crate::rig::spatial_quaternion(random() * 6.0, random() * 6.0, random() * 6.0);
                let t = [random() * 30.0, random() * 40.0, random() * 50.0];
                let mut f = frame(q, t, 1.0);
                f.origin = [0.0, 20.0, 0.0];
                f
            });
            match kind {
                1 => (frames[0].stretch, frames[1].stretch) = (1.6, 0.7),
                2 => frames[1].choice_scale = Some(1.3),
                3 => frames[1].shape = Some(crate::doc::SpatialShape { width: 1.4, taper: -0.3 }),
                _ => {}
            }
            let weight = 0.2 + random() * 0.6;
            let point = [random() * 20.0, 5.0 + random() * 40.0, random() * 10.0];
            let mesh = shared(frames, weight, point, false);
            let joint = crate::rig::skin_point(point, &[(1, weight), (2, 1.0 - weight)], None, &|id| Some(frames[id as usize - 1])).unwrap();
            for i in 0..3 {
                assert!((mesh[i] - joint[i]).abs() < 1e-9, "sample {sample}: {mesh:?} vs {joint:?}");
            }
        }
    }

    #[test]
    fn splitting_a_textured_mesh_keeps_each_faces_texture_with_it() {
        let mut m = mesh(&[3.0, 1.0, 2.0]);
        m.uvs = (0..18).map(|v| v as f32).collect();
        m.images = vec![7, NO_IMAGE, 9];
        assert_eq!(m.split(&[1.5, 2.5]).len(), 3);
        // Lowest level first: the face at 1, then 2, then 3.
        assert_eq!(m.images, vec![NO_IMAGE, 9, 7]);
        assert_eq!(&m.uvs[0..6], &[6.0, 7.0, 8.0, 9.0, 10.0, 11.0]);
        assert_eq!(&m.uvs[12..18], &[0.0, 1.0, 2.0, 3.0, 4.0, 5.0]);
    }

    #[test]
    fn a_glow_control_stretched_past_its_rest_length_lights_the_marks_of_the_texture_shown() {
        let plan = MeshPlan {
            vertices: 3,
            triangles: 1,
            positions: vec![0.0, 0.0, 10.0, 10.0, 0.0, 10.0, 0.0, 10.0, 10.0],
            slots: vec![0; 12],
            weights: (0..12).map(|i| if i % 4 == 0 { 1.0 } else { 0.0 }).collect(),
            counts: vec![1; 3],
            bones: vec![0],
            indices: vec![0, 1, 2],
            materials: vec![0],
            palette: vec![[200, 100, 50]],
            basis: [0, 1, 2],
            view_slot: vec![u32::MAX; 3],
            uvs: vec![0.0, 0.0, 1.0, 0.0, 0.0, 1.0],
            texture_slots: vec![0],
            texture_images: vec![100],
            glow: Some(Arc::new(crate::glow::GlowPlan { control: 1, marks: vec![crate::glow::GlowMarks { on: crate::glow::GlowOn::Slot(0), color: 11, core: 12 }] })),
            ..Default::default()
        };
        let joint = |i: u32| Some(match i { 0 => [0.0, 0.0], 1 => [1.0, 0.0], _ => [0.0, 1.0] });
        let glow = |stretch: f64| {
            let (still, control) = (frame([0.0, 0.0, 0.0, 1.0], [0.0; 3], 1.0), frame([0.0, 0.0, 0.0, 1.0], [0.0; 3], stretch));
            let context = MeshContext { root: [0.0, 0.0], scale: 1.0, figure_angle: 0.0, mirror: false, camera: None, joint: &joint, colors: vec![[200, 100, 50]], face: None, bend: 1.0, squash: None, swing: None, time: 0.0, puffs: None, cloth: None, surge: None, keep_points: false, shadows: None, casts: true, before: None, remember: false };
            evaluate_mesh(&plan, &|i| Some(if i == 1 { control } else { still }), context).unwrap().glow
        };
        assert!(glow(1.0).is_none(), "at rest length nothing glows");
        let lit = glow(1.75).expect("three quarters");
        assert_eq!((lit.marks[0].image, lit.marks[0].color, lit.marks[0].core), (100, 11, 12));
        assert!((lit.marks[0].color_opacity - 0.75).abs() < 1e-6);
        assert!((lit.marks[0].core_opacity as f64 - crate::glow::core(0.75)).abs() < 1e-6);
    }

    #[test]
    fn a_puff_blob_is_folded_away_until_the_figure_moves_fast_then_shown_round_off_the_part() {
        // A triangle (the part) and a blob of six points round its middle.
        let blob = [[0.0, 0.0, 1.0], [0.0, 0.0, -1.0], [1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0]];
        let mut positions = vec![0.0, 0.0, 0.0, 30.0, 0.0, 0.0, 0.0, 30.0, 0.0];
        for p in blob {
            positions.extend([10.0 + p[0], 10.0 + p[1], p[2]]);
        }
        let plan = MeshPlan {
            vertices: 9,
            triangles: 1,
            positions,
            slots: vec![0; 36],
            weights: (0..36).map(|i| if i % 4 == 0 { 1.0 } else { 0.0 }).collect(),
            counts: vec![1; 9],
            bones: vec![0],
            indices: vec![0, 1, 2],
            materials: vec![0],
            palette: vec![[200, 100, 50]],
            basis: [0, 1, 2],
            view_slot: vec![u32::MAX; 9],
            puffs: vec![crate::puffs::PuffPlan { from: 0, count: 3, start: 3, blobs: 1, per: 6, size: 30.0, many: true }],
            ..Default::default()
        };
        let joint = |i: u32| Some(match i { 0 => [0.0, 0.0], 1 => [1.0, 0.0], _ => [0.0, 1.0] });
        let still = frame([0.0, 0.0, 0.0, 1.0], [0.0; 3], 1.0);
        let place = |puffs: Option<&crate::puffs::Puffs>| {
            let context = MeshContext { root: [0.0, 0.0], scale: 1.0, figure_angle: 0.0, mirror: false, camera: None, joint: &joint, colors: vec![[200, 100, 50]], face: None, bend: 1.0, squash: None, swing: None, time: 0.0, puffs, cloth: None, surge: None, keep_points: false, shadows: None, casts: true, before: None, remember: false };
            evaluate_mesh(&plan, &|_| Some(still), context).unwrap().positions
        };
        let points = |p: &[f32]| (3..9).map(|v| [p[v * 2], p[v * 2 + 1]]).collect::<Vec<_>>();
        let folded = points(&place(None));
        assert!(folded.iter().all(|p| *p == [10.0, 10.0]), "no puff: folded to the part's middle, {folded:?}");
        let standing = crate::puffs::Puffs { tick: 20.0, roots: vec![[0.0, 0.0]; 21].into(), air: Arc::from([]) };
        assert_eq!(points(&place(Some(&standing))), folded, "standing still sheds nothing");
        // Running: the blob's latest beat let a puff go, and it is drawn round, behind the runner.
        let running = (40..80).map(|now| crate::puffs::Puffs { tick: now as f64, roots: (0..=now).map(|t| [12.0 * t as f64, 0.0]).collect::<Vec<_>>().into(), air: Arc::from([]) }).find(|p| crate::puffs::blob(&plan.puffs[0], 0, p, 1.0).is_some_and(|(_, size)| size > 0.3)).expect("a puff while running");
        let shown = points(&place(Some(&running)));
        let middle = [shown.iter().map(|p| p[0]).sum::<f32>() / 6.0, shown.iter().map(|p| p[1]).sum::<f32>() / 6.0];
        let radii: Vec<f32> = shown.iter().map(|p| (p[0] - middle[0]).hypot(p[1] - middle[1])).collect();
        assert!(radii[2] > 0.5 && (radii[2] - radii[3]).abs() < 1e-3 && (radii[4] - radii[5]).abs() < 1e-3, "round: {radii:?}");
        assert!(middle[0] < 10.0, "left behind: {middle:?}");
    }

    #[test]
    fn a_near_cut_blends_texture_coordinates_along_the_edges_it_cuts() {
        // Corner a is in front of the near plane (z 0), b and c beyond it (z 2): the cuts lie halfway along ab and ca.
        let raw = [0.0, 0.0, 0.0, 10.0, 0.0, 2.0, 0.0, 10.0, 2.0];
        let uv = clip_near_uv(&raw, [0, 1, 2], [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]], 1.0);
        assert_eq!(uv, vec![[0.0, 0.0], [0.5, 0.0], [0.0, 0.5]]);
        assert_eq!(uv.len(), clip_near(&raw, [0, 1, 2], 1.0).len(), "one per clipped corner");
    }

    #[test]
    fn a_mesh_alone_is_one_drawable_at_its_farthest_face() {
        let mut m = mesh(&[3.0, 1.0, 2.0]);
        assert_eq!(m.split(&[]), vec![MeshDrawable { index: 0, faces: (0, 3), z: 1.0 }]);
        assert_eq!(m.materials, vec![0, 1, 2]);
    }

    #[test]
    fn a_mesh_below_every_level_takes_the_lowest_level() {
        let mut m = mesh(&[3.0, 1.0, 2.0]);
        assert_eq!(m.split(&[9.0, 5.0, 5.0, f64::NAN]), vec![MeshDrawable { index: 0, faces: (0, 3), z: 5.0 }]);
    }

    #[test]
    fn levels_split_faces_keeping_their_order_and_ties_go_below() {
        let mut m = mesh(&[3.0, 1.0, 2.0, 2.0, 5.0]);
        let drawables = m.split(&[2.0, 4.0]);
        // Faces at or below 2 (1, 2, 3), then between the levels (0), then above 4 (4).
        assert_eq!(m.materials, vec![1, 2, 3, 0, 4]);
        assert_eq!(m.triangles[..3], [3, 4, 5]);
        assert_eq!(
            drawables,
            vec![MeshDrawable { index: 0, faces: (0, 3), z: 2.0 }, MeshDrawable { index: 1, faces: (3, 4), z: 4.0 }, MeshDrawable { index: 2, faces: (4, 5), z: 5.0 }]
        );
    }

    #[test]
    fn a_face_behind_the_near_plane_is_clipped_to_a_quad() {
        let camera = Camera { root: [0.0, 0.0], k: 0.01, scale: 1.0, lift: 0.0, nearest: NEAR };
        let near = camera.near();
        let raw = [0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 10.0, near + 50.0];
        let clipped = clip_near(&raw, [0, 1, 2], near);
        assert_eq!(clipped.len(), 4);
        assert!(clipped.iter().all(|p| p[2] <= near));
    }
}
