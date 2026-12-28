//! StykNowdz, a camera that rides a path (after Blender's Follow Path; docs/camera-motion.md, "Path"): camera-motion clips of
//! type `path`. The camera's eye goes along a smooth curve through the clip's points, at an even speed with an eased start
//! and stop, and looks ahead along it or at the figures it is told to.
//!
//! Points are in the world the camera all the way round sees ([`crate::parallax`], `orbited`): x and y over the stage (y
//! down) and z toward the viewer from it, in world units. The camera that comes out is an ordinary one standing anywhere
//! ([`Camera::stands`]): the point it looks at as `x`, `y` and `focus`, its `swing` and `tilt` round it and the `dolly` that
//! stands it on the path. Its zoom, lens and own rotation stay the authored camera's.

use std::collections::HashSet;
use std::sync::Arc;

use crate::doc::{Camera, CameraMotionClip, Document};
use crate::eval::Prepared;
use crate::follow::{projected, Latest};

/// Steps the curve between two points is measured in (`STEPS` in src/camera-path.mjs, which draws it).
const STEPS: usize = 32;
/// Looking ahead is along the line between the places this share of the path behind and before the camera, so it turns
/// evenly through a tight corner.
const AHEAD: f64 = 0.02;
/// Frames of a figure looked at that are worked out past the one asked for, once a playing clip has begun.
const CHUNK: usize = 16;

type Point = [f64; 3];

fn mix(a: Point, b: Point, t: f64) -> Point {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}
fn less(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn length(v: Point) -> f64 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}

/// The smooth curve through some points (a centripetal Catmull-Rom spline, which never loops between two of them) as short
/// straight steps, and how far along it each begins.
pub struct Curve {
    places: Vec<Point>,
    along: Vec<f64>,
}

impl Curve {
    pub fn new(points: &[Point]) -> Curve {
        // Two points at one place are one: a curve between them has no direction.
        let mut kept: Vec<Point> = Vec::with_capacity(points.len());
        for &p in points {
            if kept.last().is_none_or(|&last| length(less(p, last)) > 1e-6) {
                kept.push(p);
            }
        }
        let mut places: Vec<Point> = kept.first().copied().into_iter().collect();
        for i in 1..kept.len() {
            let (b, c) = (kept[i - 1], kept[i]);
            // Past either end, the curve goes on as straight as its last span.
            let a = if i > 1 { kept[i - 2] } else { mix(b, c, -1.0) };
            let d = if i + 1 < kept.len() { kept[i + 1] } else { mix(b, c, 2.0) };
            let knot = |from: Point, to: Point| length(less(to, from)).sqrt();
            let t1 = knot(a, b);
            let t2 = t1 + knot(b, c);
            let t3 = t2 + knot(c, d);
            for step in 1..=STEPS {
                let t = t1 + (t2 - t1) * step as f64 / STEPS as f64;
                let (a1, a2, a3) = (mix(a, b, t / t1), mix(b, c, (t - t1) / (t2 - t1)), mix(c, d, (t - t2) / (t3 - t2)));
                let (b1, b2) = (mix(a1, a2, t / t2), mix(a2, a3, (t - t1) / (t3 - t1)));
                places.push(mix(b1, b2, (t - t1) / (t2 - t1)));
            }
        }
        let mut along = Vec::with_capacity(places.len());
        let mut total = 0.0;
        for (i, &place) in places.iter().enumerate() {
            if i > 0 {
                total += length(less(place, places[i - 1]));
            }
            along.push(total);
        }
        Curve { places, along }
    }

    /// How long the path is, in world units.
    pub fn length(&self) -> f64 {
        self.along.last().copied().unwrap_or(0.0)
    }

    /// The place `share` of the way along the path (0 to 1), by distance.
    pub fn at(&self, share: f64) -> Point {
        let to = share.clamp(0.0, 1.0) * self.length();
        let i = self.along.partition_point(|&a| a < to).clamp(1, self.along.len().max(2) - 1);
        let (Some(&a), Some(&b)) = (self.places.get(i - 1), self.places.get(i)) else { return self.places.first().copied().unwrap_or([0.0; 3]) };
        let span = self.along[i] - self.along[i - 1];
        if span > 0.0 { mix(a, b, (to - self.along[i - 1]) / span) } else { a }
    }

    /// Which way the path goes `share` of the way along it.
    pub fn ahead(&self, share: f64) -> Point {
        less(self.at(share + AHEAD), self.at(share - AHEAD))
    }
}

/// The path clips of a document.
pub(crate) struct Ride {
    start: f64,
    duration: f64,
    enabled: bool,
    muted: Vec<(f64, f64)>,
    ease: f64,
    fade_in: f64,
    fade_out: f64,
    curve: Curve,
    aim: Option<Aim>,
}

fn smooth(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

impl Ride {
    /// The path clips of `doc`, in its order.
    pub(crate) fn all(doc: &Document) -> Vec<Ride> {
        doc.camera_motion.iter().filter(|clip| clip.kind == "path" && clip.points.len() > 1).map(|clip| Ride::new(doc, clip)).filter(|ride| ride.curve.length() > 0.0).collect()
    }

    fn new(doc: &Document, clip: &CameraMotionClip) -> Ride {
        let p = |key: &str, default: f64| clip.params.get(key).copied().unwrap_or(default);
        Ride {
            start: clip.start,
            duration: clip.duration,
            enabled: clip.enabled,
            muted: clip.muted.clone(),
            ease: p("ease", 1.0).clamp(0.0, 1.0),
            fade_in: p("fadeIn", 0.0),
            fade_out: p("fadeOut", 0.0),
            curve: Curve::new(&clip.points),
            aim: (!clip.targets.is_empty()).then(|| Aim {
                projection: Arc::new(Prepared::new(Arc::new(projected(doc, &clip.targets.iter().map(|t| t.0).collect::<HashSet<u32>>())))),
                targets: clip.targets.clone(),
                start: clip.start,
                frames: clip.duration.max(1.0) as usize,
                reach: (p("lag", 8.0) / 2.0).round().max(0.0) as usize,
                known: Latest::new(Vec::new()),
            }),
        }
    }

    /// How far along the path (0 to 1) the camera is `age` frames into the clip: its last frame is at the path's end.
    fn share(&self, age: f64) -> f64 {
        let u = (age / (self.duration - 1.0).max(1.0)).clamp(0.0, 1.0);
        u + (smooth(u) - u) * self.ease
    }

    /// How much of the shot the path has at `age`: all of it but while it fades in or out.
    fn weight(&self, age: f64) -> f64 {
        let fade = |time: f64, span: f64| if span > 0.0 { smooth((time / span).clamp(0.0, 1.0)) } else { 1.0 };
        fade(age, self.fade_in).min(fade(self.duration - age, self.fade_out))
    }

    /// `base`, the camera without this path, put on it at `tick`. `None` when what it looks at has not been worked out yet
    /// and `prepare` is off.
    pub(crate) fn over(&self, base: Option<Camera>, tick: f64, canvas: [u32; 2], prepare: bool) -> Option<Option<Camera>> {
        let age = tick - self.start;
        if !self.enabled || age < 0.0 || age >= self.duration || self.muted.iter().any(|r| tick >= r.0 && tick < r.1) {
            return Some(base);
        }
        let weight = self.weight(age);
        if weight <= 0.0 {
            return Some(base);
        }
        let c = match base {
            Some(c) if !c.is_default => c,
            _ => Camera { is_default: false, ..Camera::default() },
        };
        let unit = crate::parallax::stage_distance(c.lens, canvas) * c.scale.abs();
        let share = self.share(age);
        let eye = self.curve.at(share);
        let look = match &self.aim {
            Some(aim) => aim.at(age, canvas, prepare)?.map(|[x, y, away, near]| less([x, y, away * unit + near], eye)).filter(|v| length(*v) > unit * 1e-3),
            None => None,
        };
        let rides = standing(&c, canvas, eye, look.unwrap_or_else(|| self.curve.ahead(share)), look.map(length));
        if weight >= 1.0 {
            return Some(Some(rides));
        }
        // Fading, it glides to the path as between two keys, turning the short way round.
        let glide = |a: f64, b: f64| a + (b - a) * weight;
        let turn = rides.swing - 360.0 * ((rides.swing - c.swing) / 360.0).round();
        let focus = glide(c.focus, rides.focus);
        Some(Some(Camera {
            x: glide(c.x, rides.x),
            y: glide(c.y, rides.y),
            dolly: glide(c.dolly, rides.dolly),
            swing: glide(c.swing, turn).clamp(-crate::parallax::SWING_LIMIT, crate::parallax::SWING_LIMIT),
            tilt: glide(c.tilt, rides.tilt),
            focus: if focus == 0.0 { OFF_STAGE } else { focus },
            ..rides
        }))
    }
}

/// A camera circling a point this far off the stage stands anywhere; one circling the stage is held to its dolly's limits.
const OFF_STAGE: f64 = 1e-6;

/// The camera `c` standing at `eye` (world units, y down), looking along `look`, at a point `reach` ahead (its distance
/// from the stage at rest when not given).
pub fn standing(c: &Camera, canvas: [u32; 2], eye: Point, look: Point, reach: Option<f64>) -> Camera {
    let stage = crate::parallax::stage_distance(c.lens, canvas);
    let scale = if c.scale.abs() > 1e-9 { c.scale.abs() } else { 1.0 };
    let reach = reach.unwrap_or(stage * scale).max(stage * scale * 0.01);
    let far = length(look);
    // From the point it looks at back toward the camera, y up (`placeCamera` in src/layout/layout-scene.mjs).
    let back = if far > 0.0 { [-look[0] / far, look[1] / far, -look[2] / far] } else { [0.0, 0.0, 1.0] };
    let tilt = styk_math::asin(back[1].clamp(-1.0, 1.0)).to_degrees().clamp(-crate::parallax::TILT_LIMIT, crate::parallax::TILT_LIMIT);
    // Straight up or down, it keeps the way it was turned.
    let swing = if back[0].abs() + back[2].abs() > 1e-9 { styk_math::atan2(back[0], back[2]).to_degrees() } else { c.swing };
    let focus = eye[2] - back[2] * reach;
    let focus = if focus == 0.0 { OFF_STAGE } else { focus };
    Camera {
        x: eye[0] - back[0] * reach - f64::from(canvas[0]) / 2.0,
        y: eye[1] + back[1] * reach - f64::from(canvas[1]) / 2.0,
        is_default: false,
        dolly: stage - (reach + focus) / scale,
        swing,
        tilt,
        focus,
        ..*c
    }
}

/// Where a looked-at figure is at a frame of the clip: x and y in the world, how far toward the viewer its layer stands (in
/// the camera's distances from the stage) and how much farther its own middle is (world units). `None`: not in the frame.
type Place = Option<[f64; 4]>;

/// The figures a path looks at.
struct Aim {
    projection: Arc<Prepared>,
    targets: Vec<(u32, f64)>,
    start: f64,
    frames: usize,
    /// Smoothness: the frames either side whose places are averaged in, nearer ones more.
    reach: usize,
    /// By clip frame, what has been worked out.
    known: Latest<Vec<Option<Place>>>,
}

impl Aim {
    /// Where to look `age` frames into the clip. The outer `None`: not worked out yet, and `prepare` is off.
    fn at(&self, age: f64, canvas: [u32; 2], prepare: bool) -> Option<Place> {
        let last = self.frames - 1;
        let first = (age.max(0.0).floor() as usize).min(last);
        let next = (first + 1).min(last);
        let (from, to) = (first.saturating_sub(self.reach), (next + self.reach).min(last));
        let mut known = self.known.get();
        if (from..=to).any(|frame| known.get(frame).is_none_or(Option::is_none)) {
            if !prepare {
                return None;
            }
            let mut more = (*known).clone();
            let goal = if more.is_empty() { to } else { (to + CHUNK).min(last) };
            if more.len() <= goal {
                more.resize(goal + 1, None);
            }
            for frame in from..=goal {
                if more[frame].is_none() {
                    more[frame] = Some(self.place(self.start + frame as f64, canvas));
                }
            }
            let count = |list: &Vec<Option<Place>>| list.iter().filter(|p| p.is_some()).count();
            known = Arc::new(more);
            self.known.offer(known.clone(), |new, old| count(new) > count(old));
        }
        let smoothed = |frame: usize| -> Place {
            let (mut sum, mut total) = ([0.0; 4], 0.0);
            for near in frame.saturating_sub(self.reach)..=(frame + self.reach).min(last) {
                if let Some(Some(Some(place))) = known.get(near) {
                    let weight = (self.reach + 1 - near.abs_diff(frame)) as f64;
                    (0..4).for_each(|i| sum[i] += place[i] * weight);
                    total += weight;
                }
            }
            (total > 0.0).then(|| sum.map(|v| v / total))
        };
        Some(match (smoothed(first), smoothed(next)) {
            (Some(a), Some(b)) => Some(std::array::from_fn(|i| a[i] + (b[i] - a[i]) * (age - first as f64).clamp(0.0, 1.0))),
            (a, b) => a.or(b),
        })
    }

    /// The weighted middle of the figures at `tick`: of a 3D one its posed model's, where it stands in 3D; of a flat one
    /// what is drawn of it, on its layer.
    fn place(&self, tick: f64, canvas: [u32; 2]) -> Place {
        let mut frame = self.projection.evaluate_figures(tick);
        // Seen from the front at rest: where a figure stands does not depend on the camera.
        frame.camera = None;
        let doc = &self.projection.doc;
        let roots = crate::parallax::join_roots(&frame);
        let mut flat = None;
        let (mut sum, mut total) = ([0.0; 4], 0.0);
        for &(uid, weight) in self.targets.iter().filter(|t| t.1 > 0.0) {
            let Some(slot) = frame.objects.iter().position(|o| o.uid == uid) else { continue };
            let middle = match crate::layout::posed_mesh(doc, &frame, uid) {
                Some(mesh) => middle(&mesh.points),
                None => {
                    let scene = flat.get_or_insert_with(|| crate::geometry::build_measured(doc, &frame));
                    scene.objects.get(slot).filter(|g| g.resolved).and_then(|g| g.extent).map(|e| [(e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0, 0.0])
                }
            };
            let Some(([rest_x, rest_y], d)) = crate::follow::distance_of(doc, &frame, &roots, slot, canvas.map(f64::from)) else { continue };
            let Some([x, y, z]) = middle else { continue };
            for (sum, value) in sum.iter_mut().zip([rest_x + d * (x - rest_x), rest_y + d * (y - rest_y), 1.0 - d, d * z]) {
                *sum += value * weight;
            }
            total += weight;
        }
        (total > 0.0).then(|| sum.map(|v| v / total))
    }
}

/// The middle of the box round some points (x, y, z each).
fn middle(points: &[f32]) -> Option<Point> {
    let (mut low, mut high) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for point in points.chunks_exact(3) {
        for i in 0..3 {
            low[i] = low[i].min(f64::from(point[i]));
            high[i] = high[i].max(f64::from(point[i]));
        }
    }
    (low[0] <= high[0]).then(|| std::array::from_fn(|i| (low[i] + high[i]) / 2.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CANVAS: [u32; 2] = [960, 540];

    fn near(a: Point, b: Point, within: f64) {
        assert!(length(less(a, b)) < within, "{a:?} is not {b:?}");
    }

    #[test]
    fn a_path_goes_through_its_points_at_an_even_speed() {
        let points = [[0.0, 0.0, 0.0], [300.0, 0.0, 50.0], [300.0, -100.0, 900.0], [-200.0, 40.0, 900.0]];
        let curve = Curve::new(&points);
        near(curve.at(0.0), points[0], 1e-9);
        near(curve.at(1.0), points[3], 1e-9);
        for p in points {
            assert!(curve.places.iter().any(|&q| length(less(p, q)) < 1e-6), "through {p:?}");
        }
        let step = curve.length() / 200.0;
        for i in 0..200 {
            let gone = length(less(curve.at((i + 1) as f64 / 200.0), curve.at(i as f64 / 200.0)));
            assert!(gone <= step * 1.0001 && gone > step * 0.97, "step {i}: {gone} of {step}");
        }
        // A straight path stays straight, and points on top of each other are one.
        let straight = Curve::new(&[[0.0; 3], [0.0; 3], [0.0, 0.0, 100.0]]);
        near(straight.at(0.25), [0.0, 0.0, 25.0], 1e-9);
        assert_eq!(Curve::new(&[[5.0; 3], [5.0; 3]]).length(), 0.0);
        near(Curve::new(&[[5.0; 3], [5.0; 3]]).at(0.5), [5.0; 3], 1e-9);
    }

    /// A camera put on a path stands where it was put and sees what is ahead at the centre of its view, wherever it stands
    /// and looks: past the stage and away from it too.
    #[test]
    fn a_camera_stands_where_it_is_put_and_looks_where_it_is_told() {
        for lens in [50.0, 24.0] {
            for scale in [1.0, 0.6] {
                let c = Camera { is_default: false, lens, scale, swing: 20.0, dolly: 300.0, ..Camera::default() };
                for eye in [[480.0, 270.0, 1400.0], [900.0, 100.0, 0.0], [-300.0, 500.0, -2500.0]] {
                    for look in [[0.0, 0.0, -1.0], [1.0, 0.0, 0.0], [0.3, 0.5, 0.9], [-2.0, -0.4, -1.0]] {
                        let at = standing(&c, CANVAS, eye, look, None);
                        assert_eq!((at.lens, at.scale, at.angle), (c.lens, c.scale, c.angle), "its own zoom, lens and rotation stay");
                        let stands = at.stands(CANVAS);
                        assert!(stands > 0.0);
                        let pivot = [480.0 + at.x, 270.0 + at.y, at.focus];
                        let swing = at.swung().unwrap_or_else(|| crate::parallax::Swing::still(&at));
                        let distance = crate::parallax::stage_distance(lens, CANVAS) * scale / at.push(CANVAS);
                        // A point ahead is at the centre of the view, as far off as it is from the eye.
                        let far = 700.0 / length(look);
                        let ahead: Point = std::array::from_fn(|i| eye[i] + look[i] * far);
                        let (seen, shows) = swing.seen_from(pivot, distance, stands, ahead).expect("it is ahead");
                        assert!((seen[0] - pivot[0]).abs() < 1e-4 && (seen[1] - pivot[1]).abs() < 1e-4, "{eye:?} {look:?}: seen at {seen:?}, the centre is {pivot:?}");
                        assert!((shows - distance / 700.0).abs() < 1e-6 * shows, "{eye:?} {look:?}: {shows}");
                        // And one behind is not seen.
                        let behind: Point = std::array::from_fn(|i| eye[i] - look[i] * far);
                        assert!(swing.seen_from(pivot, distance, stands, behind).is_none());
                    }
                }
            }
        }
    }
}
