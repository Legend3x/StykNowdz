//! Frame evaluation: the timeline, native Pivot tweening (`evaluatedNativeFrame`)
//! with its property channels ([`crate::channels`]) and the
//! StykAnimate layer sheet (`sampleLayerSheet`).
//!
//! Evaluation is a pure function of an immutable [`Prepared`] document and a
//! tick, so any number of threads can evaluate different ticks concurrently.
//! Each tweened channel only reads the four keyframes around its interval
//! (Pivot's monotone cubic only needs the neighbouring secants), so cost is
//! O(segments) per figure, independent of how long the keyframe run is.

use std::collections::HashMap;
use std::sync::Arc;

use crate::doc::*;

pub(crate) mod retained;

/// One key of a native or virtual (pose-track) timeline.
#[derive(Clone, Debug)]
pub struct KeyRef {
    pub frame: Arc<Keyframe>,
    pub duration: u32,
    pub easing: Option<Easing>,
    pub origin: Option<FrameRef>,
}

/// Where an evaluated pose came from, for editing.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum FrameRef {
    Keyframe(usize),
    Source(Arc<str>),
}

#[derive(Clone, Debug)]
pub struct Seq {
    pub keys: Vec<KeyRef>,
    pub version: u32,
    pub auto_easing: bool,
    /// Authored key ticks of a pose track (empty for native timelines).
    pub ticks: Vec<f64>,
}

#[derive(Clone, Copy, Debug)]
pub struct Row {
    pub start: u32,
    pub count: u32,
}

/// An evaluated scene at one tick.
#[derive(Clone, Debug, Default)]
pub struct Frame {
    pub tick: f64,
    /// `_vfxTimelineTick`: retained source/template clock for inherited effect clips.
    pub retained_vfx_tick: Option<f64>,
    pub objects: Vec<Arc<Object>>,
    pub draw_order: Vec<u32>,
    pub camera: Option<Camera>,
    pub background: u32,
    pub background_b: u32,
    pub background_mix: f64,
    /// Exactly authored poses: their key and slot (None while tweening).
    pub origins: Vec<Option<(FrameRef, u32)>>,
    /// Presence-clock movieclips carried by the pose (`movieclipContinuations`).
    pub continuations: Vec<(u32, Arc<MovieclipPlayback>)>,
    /// Scene colour key (ARGB), if any.
    pub background_color: Option<u32>,
    /// StykNowdz: the wind a Scene key sets (`_stykWind`; `Some(None)`: still), or `None` for the document's
    /// ([`Prepared::wind_on`]).
    pub wind: Option<Option<crate::wind::Wind>>,
    /// The scene's own per-pose effects (`_stykVfx` of the frame), tweened:
    /// an input of [`Frame::vfx`].
    pub pose_vfx: Option<Arc<crate::vfx::Stacks>>,
    /// Every effect to draw at this tick, resolved ([`crate::vfx::evaluate`]).
    /// `None` when there is none, and always for a document without effects.
    pub vfx: Option<Arc<crate::vfx::FrameVfx>>,
    /// Export's `hasDrawableVfx`, by object slot, including active saved scopes
    /// which paint no effect. Metadata only; [`Frame::vfx`] keeps its render semantics.
    pub export_vfx: Vec<bool>,
    /// How far parallax layers move each object while the scene camera is shown
    /// ([`crate::parallax`]); `None` when nothing moves.
    pub parallax: Option<Arc<crate::parallax::Parallax>>,
}

/// For each figure a layer's keys replace, the keys (by index) that replace it and the pose source each shows, in key order.
type PatchIndex = HashMap<u32, Vec<(u32, Arc<str>)>>;

/// A document plus the timing tables evaluation needs, built once per revision.
pub struct Prepared {
    pub doc: Arc<Document>,
    pub native: Seq,
    pub rows: Vec<Row>,
    pub total_ticks: u32,
    /// Whether evaluation resolves effects: the document or one of its
    /// movieclips has effect clips or per-pose stacks.
    pub has_vfx: bool,
    tracks: HashMap<String, Arc<Seq>>,
    imported: HashMap<String, bool>,
    /// The pose track of each replaced movieclip, by layer and replaced uid (`patchChannels`), made when a replacement is tweened and
    /// asks for it ([`Prepared::patch_track`]): a clip of every figure of a project replaces thousands, each with a track as long as the layer's.
    ///
    /// These three are caches that the page's thread and the workers both read and fill, so none of them is waited for (D7: a page's thread may
    /// not wait on a lock): each is taken with one attempt ([`styk_doc::lock::once`]), and where another thread holds it the answer is made
    /// again and not kept. What is made is made with no lock held.
    patches: HashMap<(String, u32), std::sync::Mutex<Option<Arc<Seq>>>>,
    /// Per layer, for each figure its keys replace: the keys that do and the pose source each shows ([`PatchIndex`]), made on first use.
    patch_index: HashMap<String, std::sync::Mutex<Option<Arc<PatchIndex>>>>,
    /// The replacement tracks made, by layer and which keys replace the figure with what: the figures of a clip are all replaced the same way
    /// (but for the one the clip sits at), so thousands of them share one track.
    patch_seqs: std::sync::Mutex<HashMap<(String, Vec<(u32, Arc<str>)>), Arc<Seq>>>,
    /// Presence-clock spans per movieclip instance: (start, end, elapsed, rate).
    presence: HashMap<u32, Vec<(f64, f64, f64, f64)>>,
    /// Follow camera clips and their shaped paths ([`crate::follow`]).
    follow: Option<crate::follow::Follow>,
    /// The property channels the native timeline is evaluated with ([`crate::channels`]).
    channels: Option<crate::channels::Compiled>,
    /// Retained crop baseline prepared once; source arithmetic has one typed owner.
    pub(crate) source: Option<Arc<Prepared>>,
    /// The figures with swaying bones, by id ([`crate::sway`]): their frames are posed with the sway of the ticks before.
    sway: HashMap<u32, Arc<crate::sway::Plan>>,
    /// What each tick's swaying figures were keyed to (uid, root, angles), made on first use and shared by the frames
    /// after it. A cache the page's thread and the workers both fill, taken with one attempt like the patches above.
    sway_history: std::sync::Mutex<HashMap<u32, SwayTick>>,
    /// The figures with billowing surfaces ([`crate::billow`]): their poses are given the frame's time.
    billow: std::collections::HashSet<u32>,
    /// The figures whose meshes shed puffs ([`crate::puffs`]): their poses are given where they stood before.
    puffs: std::collections::HashSet<u32>,
    /// The figures with cloth ([`crate::cloth`]), and what each tick's skin puts their cloth at, by (tick, uid): made on
    /// first use, taken with one attempt like the caches above.
    cloth: std::collections::HashSet<u32>,
    cloth_ticks: std::sync::Mutex<HashMap<(u32, u32), Option<Arc<crate::cloth::ClothTick>>>>,
    /// StykNowdz: an aura or lightning of the document may move a figure's hair and cape ([`crate::surge`]).
    surging: bool,
    /// StykNowdz: a Scene key (or a pose) sets its own wind ([`Prepared::wind_on`]), and whether no wind blows at all
    /// (what bakes are worked out with, [`Prepared::without_wind`]).
    keyed_wind: bool,
    calm: bool,
    /// The wind of each tick a layer sheet's Scene track was sampled for, by the tick's bits: taken with one attempt
    /// like the caches above.
    wind_ticks: std::sync::Mutex<HashMap<u64, Option<crate::wind::Wind>>>,
}

/// One tick of [`Prepared::sway_history`]: each figure's uid, root, angles and the air it stood in ([`Prepared::air`]).
type SwayTick = Arc<[(u32, [f64; 2], Arc<[f64]>, [f64; 2])]>;
/// The most ticks [`Prepared::sway_history`] holds before it starts again.
const SWAY_TICKS: usize = 512;

/// `shortest(a)`: the angle in (-π, π], with V8's rounding (tweened angles are stored
/// when a gesture commits, D16).
pub fn shortest(a: f64) -> f64 {
    styk_math::shortest(a)
}

pub fn frame_ticks(duration: u32) -> u32 {
    duration
}

fn same_sign(a: f64, b: f64) -> bool {
    js_sign(a) == js_sign(b)
}

fn js_sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        0.0
    }
}

fn endpoint_slope(h0: f64, h1: f64, d0: f64, d1: f64) -> f64 {
    let mut m = ((2.0 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if !same_sign(m, d0) {
        return 0.0;
    }
    if !same_sign(d0, d1) && m.abs() > 3.0 * d0.abs() {
        m = 3.0 * d0;
    }
    m
}

fn interior_slope(h0: f64, h1: f64, before: f64, after: f64) -> f64 {
    if before == 0.0 || after == 0.0 || before.is_nan() || after.is_nan() || !same_sign(before, after) {
        return 0.0;
    }
    let w = (2.0 * h0 + h1) / (3.0 * (h0 + h1));
    (before * after) / (w * before + (1.0 - w) * after)
}

fn bezier_coordinate(t: f64, a: f64, b: f64) -> f64 {
    // `(1 - t) ** 2` is `x * x` in V8; `t ** 3` is V8's `pow` (D16): `t * t * t` rounds twice
    // and stored channel values differed in their last bit.
    3.0 * (1.0 - t).powi(2) * t * a + 3.0 * (1.0 - t) * t * t * b + styk_math::pow(t, 3.0)
}

pub fn cubic_bezier_progress(t: f64, p: [f64; 4]) -> f64 {
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }
    let (mut low, mut high, mut u) = (0.0, 1.0, t);
    for _ in 0..40 {
        let x = bezier_coordinate(u, p[0], p[2]);
        if (x - t).abs() < 1e-10 {
            break;
        }
        if x < t {
            low = u;
        } else {
            high = u;
        }
        u = (low + high) / 2.0;
    }
    bezier_coordinate(u, p[1], p[3])
}

pub fn eased_progress(easing: Option<&Easing>, fraction: f64) -> f64 {
    let t = fraction.clamp(0.0, 1.0);
    match easing.map(|e| e.mode).unwrap_or(EasingMode::Linear) {
        EasingMode::Auto => t * t * (3.0 - 2.0 * t),
        EasingMode::Bezier => cubic_bezier_progress(t, easing.unwrap().bezier),
        EasingMode::EaseIn => cubic_bezier_progress(t, [0.42, 0.0, 1.0, 1.0]),
        EasingMode::EaseOut => cubic_bezier_progress(t, [0.0, 0.0, 0.58, 1.0]),
        EasingMode::Linear => t,
        EasingMode::Constant => {
            if t < 1.0 {
                0.0
            } else {
                1.0
            }
        }
    }
}

/// Monotone cubic Hermite through optional Auto neighbours (`autoValue`).
pub fn auto_value(a: f64, b: f64, fraction: f64, duration: f64, previous: Option<(f64, f64)>, following: Option<(f64, f64)>) -> f64 {
    if fraction <= 0.0 || !(duration > 0.0) {
        return a;
    }
    if fraction >= 1.0 {
        return b;
    }
    if a == b {
        return a;
    }
    let slope = (b - a) / duration;
    let tangent = |other: Option<(f64, f64)>, h: f64, before: bool| -> f64 {
        let Some((value, d_other)) = other else { return 0.0 };
        if !(d_other > 0.0) || !value.is_finite() {
            return 0.0;
        }
        let d = if before { (a - value) / d_other } else { (value - b) / d_other };
        if d == 0.0 || d.is_nan() || js_sign(d) != js_sign(slope) {
            return 0.0;
        }
        let w1 = 2.0 * h + d_other;
        let w2 = h + 2.0 * d_other;
        (w1 + w2) / (w1 / d + w2 / slope)
    };
    let m0 = tangent(previous, duration, true);
    let m1 = tangent(following, duration, false);
    let (t, t2, t3) = (fraction, fraction * fraction, fraction * fraction * fraction);
    let value = a + (b - a) * (3.0 * t2 - 2.0 * t3) + duration * ((t3 - 2.0 * t2 + t) * m0 + (t3 - t2) * m1);
    value.clamp(a.min(b), a.max(b))
}

/// The interpolation context of one keyframe interval: channel values are
/// read at keys index-1, index, index+1 and index+2.
struct Sampler<'a> {
    seq: &'a Seq,
    index: usize,
    /// Unwrap angles along the whole run of keys, as the editor does (see [`Sampler::angle`]).
    exact: bool,
    t: f64,
    auto: bool,
    auto_prev: bool,
    auto_next: bool,
    legacy: bool,
    has_prev: bool,
    has_next2: bool,
    /// frameTicks of keys index-1, index, index+1.
    ticks: [f64; 3],
    /// Whether keys index+1 is not the last key (pchip may extend to index+2).
    can_extend_right: bool,
}

impl<'a> Sampler<'a> {
    fn new(seq: &'a Seq, index: usize, t: f64, exact: bool) -> Sampler<'a> {
        let keys = &seq.keys;
        let mode = |k: usize| keys.get(k).and_then(|f| f.easing).map(|e| e.mode);
        let ticks = |k: Option<usize>| k.and_then(|k| keys.get(k)).map(|f| frame_ticks(f.duration) as f64).unwrap_or(0.0);
        Sampler {
            seq,
            index,
            exact,
            t,
            auto: mode(index) == Some(EasingMode::Auto),
            auto_prev: index > 0 && mode(index - 1) == Some(EasingMode::Auto),
            auto_next: mode(index + 1) == Some(EasingMode::Auto),
            legacy: seq.auto_easing && keys[index].easing.is_none(),
            has_prev: index > 0,
            has_next2: index + 2 < keys.len(),
            ticks: [ticks(index.checked_sub(1)), ticks(Some(index)), ticks(Some(index + 1))],
            can_extend_right: index + 1 < keys.len() - 1,
        }
    }

    /// Whether [`Sampler::value_from`] reads the values at keys index-1 and index+2 (those at index and index+1 it always reads):
    /// a channel whose value there it does not read need not be looked up.
    fn reads_outer(&self) -> [bool; 2] {
        if self.auto {
            [self.auto_prev && self.has_prev, self.auto_next && self.has_next2]
        } else if self.legacy {
            [self.has_prev && self.ticks[0] > 1.0, self.can_extend_right && self.ticks[2] > 1.0]
        } else {
            [false, false]
        }
    }

    /// `v` = values at keys [index-1, index, index+1, index+2].
    fn value(&self, v: [Option<f64>; 4], angular: bool) -> f64 {
        self.value_from(v, angular, None)
    }

    /// An angle, with `far(k)` reading the channel at any key `k`. Pivot's own easing
    /// unwraps an angle along the whole run of tweened keys before the interval, so
    /// the value the editor stores can sit whole turns away from the one unwrapped
    /// from the previous key alone. Both draw the same; when records are produced
    /// (`exact`) the editor's chain is followed, at a cost that grows with the run.
    fn angle(&self, v: [Option<f64>; 4], far: &dyn Fn(usize) -> Option<f64>) -> f64 {
        self.value_from(v, true, self.unwrapped_before(&v, far))
    }

    /// The unwrapped angle at key index-1 when the run starts before it.
    fn unwrapped_before(&self, v: &[Option<f64>; 4], far: &dyn Fn(usize) -> Option<f64>) -> Option<f64> {
        if !self.exact || self.auto || !self.legacy || !(self.has_prev && self.ticks[0] > 1.0 && v[0].is_some()) {
            return None;
        }
        let ticks = |k: usize| frame_ticks(self.seq.keys[k].duration) as f64;
        let mut left = self.index - 1;
        while left > 0 && ticks(left - 1) > 1.0 && far(left - 1).is_some() {
            left -= 1;
        }
        let mut value = far(left)?;
        for k in left + 1..self.index {
            value += shortest(far(k)? - value);
        }
        Some(value)
    }

    fn value_from(&self, v: [Option<f64>; 4], angular: bool, before: Option<f64>) -> f64 {
        let (Some(a), Some(b)) = (v[1], v[2]) else { return v[1].unwrap_or(0.0) };
        let t = self.t;
        if self.auto {
            let end = if angular { a + shortest(b - a) } else { b };
            let previous = if self.auto_prev && self.has_prev {
                v[0].map(|value| (if angular { a - shortest(a - value) } else { value }, self.ticks[0]))
            } else {
                None
            };
            let following = if self.auto_next && self.has_next2 {
                v[3].map(|value| (if angular { end + shortest(value - b) } else { value }, self.ticks[2]))
            } else {
                None
            };
            return auto_value(a, end, t, self.ticks[1], previous, following);
        }
        if !self.legacy {
            return a + if angular { shortest(b - a) } else { b - a } * t;
        }
        let left = self.has_prev && self.ticks[0] > 1.0 && v[0].is_some();
        let right = self.can_extend_right && self.ticks[2] > 1.0 && v[3].is_some();
        let unwrap = |prev: f64, value: f64| if angular { prev + shortest(value - prev) } else { value };
        let u0 = if left { before.unwrap_or_else(|| v[0].unwrap()) } else { 0.0 };
        let u1 = if left { unwrap(u0, a) } else { a };
        let u2 = unwrap(u1, b);
        if !left && !right {
            return u1 + (u2 - u1) * t;
        }
        let u3 = if right { unwrap(u2, v[3].unwrap()) } else { 0.0 };
        let (h0, h1) = (self.ticks[0], self.ticks[1]);
        let h2 = if right {
            // frameTicks(frames[index + 1]) is the interval index+1 → index+2.
            self.ticks[2]
        } else {
            0.0
        };
        let d0 = if left { (u1 - u0) / h0 } else { 0.0 };
        let d1 = (u2 - u1) / h1;
        let d2 = if right { (u3 - u2) / h2 } else { 0.0 };
        let m1 = if !left { endpoint_slope(h1, h2, d1, d2) } else { interior_slope(h0, h1, d0, d1) };
        let m2 = if !right { endpoint_slope(h1, h0, d1, d0) } else { interior_slope(h1, h2, d1, d2) };
        let (t2, t3) = (t * t, t * t * t);
        (2.0 * t3 - 3.0 * t2 + 1.0) * u1 + (t3 - 2.0 * t2 + t) * h1 * m1 + (3.0 * t2 - 2.0 * t3) * u2 + (t3 - t2) * h1 * m2
    }
}

pub(crate) fn color_tween(a: u32, b: u32, t: f64) -> u32 {
    let (am, bm) = (a >> 24, b >> 24);
    if am == 0 && bm == 0 {
        return a;
    }
    let mut out = 0u32;
    for i in 0..4 {
        let mut av = (a >> (i * 8)) & 255;
        let mut bv = (b >> (i * 8)) & 255;
        if i < 3 {
            if am == 0 {
                av = bv;
            }
            if bm == 0 {
                bv = av;
            }
        }
        let v = av as f64 + ((bv as f64 - av as f64) * t).trunc();
        out |= ((v as i64 as u32) & 255) << (i * 8);
    }
    out
}

/// `tweenBackground` in src/pivot/background.mjs.
fn tween_background(start: &Keyframe, end: &Keyframe, duration: u32, t: f64) -> (u32, u32, f64) {
    let (mut a, mut b, mut m) = (start.background, start.background_b, start.background_mix);
    let (c, d, n) = (end.background, end.background_b, end.background_mix);
    if a == c && b == d && m == n {
        return (a, b, m);
    }
    let duration = if duration == 0 { 1.0 } else { duration as f64 };
    let mut j = t * duration;
    if (j - j.round()).abs() < 1e-9 {
        j = j.round();
    }
    let lerp = |x: f64, y: f64| x + ((j * (y - x)) / duration).trunc();
    let mut fallback = false;
    if m != 0.0 && n != 0.0 {
        if a == c && b == d {
            m = lerp(m, n);
        } else if a == d && b == c {
            m = lerp(m, 255.0 - n);
        } else {
            fallback = true;
        }
    } else if m != 0.0 {
        if c == a {
            m = lerp(m, 0.0);
        } else if c == b {
            m = lerp(m, 255.0);
        } else {
            fallback = true;
        }
    } else if n != 0.0 {
        if a == c {
            b = d;
            m = lerp(0.0, n);
        } else if a == d {
            a = c;
            b = d;
            m = lerp(255.0, n);
        } else {
            fallback = true;
        }
    } else {
        b = c;
        m = ((255.0 * j) / duration).floor();
    }
    if fallback {
        a = if start.background_mix >= 128.0 { start.background_b } else { start.background };
        b = if end.background_mix >= 128.0 { end.background_b } else { end.background };
        if a == b {
            b = 0;
            m = 0.0;
        } else {
            m = ((255.0 * j) / duration).floor();
        }
    }
    if m >= 254.0 {
        a = b;
        b = 0;
        m = 0.0;
    }
    (a, b, m)
}

fn frame_of(key: &KeyRef) -> Frame {
    let k = &key.frame;
    Frame {
        tick: 0.0,
        retained_vfx_tick: k.retained_vfx_tick,
        objects: k.objects.clone(),
        draw_order: k.draw_order.clone(),
        camera: k.camera,
        background: k.background,
        background_b: k.background_b,
        background_mix: k.background_mix,
        origins: match &key.origin {
            Some(o) => (0..k.objects.len() as u32).map(|slot| Some((o.clone(), slot))).collect(),
            None => vec![None; k.objects.len()],
        },
        continuations: k.continuations.clone(),
        background_color: k.background_color,
        wind: k.wind,
        pose_vfx: k.vfx.clone(),
        vfx: None,
        export_vfx: Vec::new(),
        parallax: None,
    }
}

/// `evaluatedNativeFrame`: one interval of a native or virtual timeline.
pub fn evaluate_native(doc: &Document, seq: &Seq, index: usize, t: f64) -> Frame {
    evaluate_interval(doc, seq, index, t, false, None)
}

/// [`evaluate_native`] with every stored value as the editor computes it, for
/// records (see [`Sampler::angle`]); tweening only the figures `uids` (and those they
/// hang from) when given, as a figure's pose channel samples its track (`requestedUids`).
pub(crate) fn evaluate_native_exact_only(doc: &Document, seq: &Seq, index: usize, t: f64, uids: Option<&[u32]>, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
    evaluate_interval_checked(doc, seq, index, t, true, uids, cancelled)
}

fn evaluate_interval(doc: &Document, seq: &Seq, index: usize, t: f64, exact: bool, only: Option<&[u32]>) -> Frame {
    evaluate_interval_checked(doc, seq, index, t, exact, only, &|| false)
}
fn evaluate_interval_checked(doc: &Document, seq: &Seq, index: usize, t: f64, exact: bool, only: Option<&[u32]>, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
    if cancelled() { return Frame::default(); }
    let mut frame = tween_interval(doc, seq, index, t, exact, only, cancelled);
    if !cancelled() { correct_origins_checked(doc, &mut frame, cancelled); }
    frame
}

/// `correctAnimationOrigins`: every unjoined figure with an animation origin is placed so
/// that its pivot lands where its pose says, as each native interval leaves it.
pub(crate) fn correct_origins(doc: &Document, frame: &mut Frame) { correct_origins_checked(doc, frame, &|| false); }
fn correct_origins_checked(doc: &Document, frame: &mut Frame, cancelled: &(dyn Fn() -> bool + Sync)) {
    if !doc.origins {
        return;
    }
    for object in frame.objects.iter_mut() {
        if cancelled() { return; }
        let Some(figure) = doc.figure(object.figure) else { continue };
        if let Some(root) = crate::origin::corrected_root(figure, object) {
            Arc::make_mut(object).root = root;
        }
    }
}

fn tween_interval(doc: &Document, seq: &Seq, index: usize, t: f64, exact: bool, only: Option<&[u32]>, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
    let keys = &seq.keys;
    let Some(a) = keys.get(index) else { return Frame::default() };
    let Some(b) = keys.get(index + 1) else { return frame_of(a) };
    if t <= 0.0 || (seq.version < 5 && a.easing.is_none()) {
        return frame_of(a);
    }
    if t >= 1.0 {
        return frame_of(b);
    }
    let auto = a.easing.map(|e| e.mode) == Some(EasingMode::Auto);
    let t = if auto { t } else { eased_progress(a.easing.as_ref(), t) };
    if t <= 0.0 {
        return frame_of(a);
    }
    if t >= 1.0 {
        return frame_of(b);
    }
    let sampler = Sampler::new(seq, index, t, exact);
    let around = |k: Option<usize>| k.and_then(|k| keys.get(k)).map(|f| &f.frame);
    let frames = [around(index.checked_sub(1)), Some(&a.frame), Some(&b.frame), around(Some(index + 2))];
    // A figure's trajectory needs only its figures and those they hang from in either key.
    let needed: Option<std::collections::HashSet<u32>> = only.map(|uids| {
        let mut needed: std::collections::HashSet<u32> = uids.iter().copied().collect();
        let mut queue: Vec<u32> = uids.to_vec();
        let mut i = 0;
        while i < queue.len() {
            for key in [&a.frame, &b.frame] {
                let parent = key.object(queue[i]).and_then(|o| o.join).and_then(|j| key.objects.get(j.slot as usize));
                if let Some(parent) = parent
                    && needed.insert(parent.uid)
                {
                    queue.push(parent.uid);
                }
            }
            i += 1;
        }
        needed
    });
    let mut objects = Vec::with_capacity(a.frame.objects.len());
    for (slot, o) in a.frame.objects.iter().enumerate() {
        if cancelled() { return Frame::default(); }
        if needed.as_ref().is_some_and(|needed| !needed.contains(&o.uid)) {
            objects.push(o.clone());
            continue;
        }
        let Some(next) = b.frame.object_near(o.uid, slot).filter(|n| n.figure == o.figure) else {
            objects.push(o.clone());
            continue;
        };
        let Some(fig) = doc.figure(o.figure) else {
            objects.push(o.clone());
            continue;
        };
        let recs: [Option<&Object>; 4] = frames.map(|f| f.and_then(|f| f.object_near(o.uid, slot)).filter(|x| x.figure == o.figure).map(|x| &**x));
        objects.push(Arc::new(tween_object(&sampler, fig, o, next, &recs, auto, cancelled)));
    }
    let camera = match (a.frame.camera, b.frame.camera) {
        (Some(ca), Some(cb)) => {
            let cams = frames.map(|f| f.map(|f| f.camera.unwrap_or_default()));
            let get = |k: fn(&Camera) -> f64| cams.map(|c| c.as_ref().map(k));
            // A baked parallax offset tweens when either key has one; a key without one is at zero.
            let motion_offset = (ca.motion_offset.is_some() || cb.motion_offset.is_some()).then(|| {
                [sampler.value(get(|c| c.motion_offset.map_or(0.0, |o| o[0])), false), sampler.value(get(|c| c.motion_offset.map_or(0.0, |o| o[1])), false)]
            });
            Some(Camera {
                x: sampler.value(get(|c| c.x), false),
                y: sampler.value(get(|c| c.y), false),
                scale: sampler.value(get(|c| c.scale), false),
                angle: sampler.angle(get(|c| c.angle), &|k| keys.get(k).map(|f| f.frame.camera.unwrap_or_default().angle)),
                is_default: false,
                motion_offset,
                dolly: sampler.value(get(|c| c.dolly), false),
                lens: sampler.value(get(|c| c.lens), false),
                swing: sampler.value(get(|c| c.swing), false),
                tilt: sampler.value(get(|c| c.tilt), false),
                focus: sampler.value(get(|c| c.focus), false),
            })
        }
        _ => a.frame.camera,
    };
    let bg_t = if auto { eased_progress(a.easing.as_ref(), t) } else { t };
    let (background, background_b, background_mix) = tween_background(&a.frame, &b.frame, a.duration, bg_t);
    Frame {
        tick: 0.0,
        retained_vfx_tick: a.frame.retained_vfx_tick,
        pose_vfx: a.frame.vfx.as_ref().map(|stacks| crate::vfx::interpolate(stacks, b.frame.vfx.as_ref(), t)),
        vfx: None,
        export_vfx: Vec::new(),
        parallax: None,
        origins: vec![None; objects.len()],
        continuations: a.frame.continuations.clone(),
        background_color: a.frame.background_color,
        wind: a.frame.wind,
        objects,
        draw_order: a.frame.draw_order.clone(),
        camera,
        background,
        background_b,
        background_mix,
    }
}

fn tween_object(s: &Sampler, fig: &Figure, o: &Object, next: &Object, recs: &[Option<&Object>; 4], auto: bool, cancelled: &(dyn Fn() -> bool + Sync)) -> Object {
    let t = s.t;
    // The poses the interpolation of a number reads: the keys before and after the interval only where it reads them, so that a
    // channel is not worked out for every segment at a key it is not read at.
    let outer = s.reads_outer();
    let used: [Option<&Object>; 4] = [recs[0].filter(|_| outer[0]), recs[1], recs[2], recs[3].filter(|_| outer[1])];
    let read = |f: &dyn Fn(&Object) -> f64| used.map(|r| r.map(f));
    let mut out = o.clone();
    // IK: controller targets and follower angles tween with the pose (`interpolateIK`).
    if let Some(table) = &o.ik {
        let at = |k: usize| s.seq.keys.get(k).and_then(|f| f.frame.object(o.uid)).filter(|x| x.figure == o.figure).and_then(|x| x.ik.as_deref());
        let value = |v: [Option<f64>; 4], angular: bool, far: &dyn Fn(usize) -> Option<f64>| if angular { s.angle(v, far) } else { s.value(v, false) };
        out.ik = Some(Arc::new(crate::ik::tween(table, recs.map(|r| r.and_then(|x| x.ik.as_deref())), t, &value, &at)));
    }
    // Effects: matching identities interpolate toward the next pose's (`interpolateVfx`).
    if let Some(stacks) = &o.vfx {
        out.vfx = Some(crate::vfx::interpolate(stacks, next.vfx.as_ref(), t));
    }
    // The 2D face (StykNowdz): states hold until the next key, its numbers tween (`interpolateFace`).
    if o.face.is_some() || next.face.is_some() {
        out.face = crate::face::interpolate(o.face.as_deref(), next.face.as_deref(), t).map(Arc::new);
    }
    // Squash and stretch (StykNowdz): the amount and direction tween (`interpolateSquash`).
    if o.squash.is_some() || next.squash.is_some() {
        out.squash = crate::squash::interpolate(o.squash.as_ref(), next.squash.as_ref(), t);
    }
    // A part's own shape in a key (StykNowdz: a trapezoid's widths, a curve) tweens toward the next key's.
    if o.sticknodes_shapes.is_some() || next.sticknodes_shapes.is_some() {
        out.sticknodes_shapes = crate::sticknodes::tween(fig, used, &|v| s.value(v, false)).or_else(|| o.sticknodes_shapes.clone());
    }
    // 3D: perspective and part proportions tween linearly within their limits (`interpolateSpatialPose`).
    if o.spatial.is_some() || next.spatial.is_some() {
        out.spatial = Some(Arc::new(crate::spatial::interpolate_pose(o, next, t)));
    }
    out.root = [s.value(read(&|x| x.root[0]), false), s.value(read(&|x| x.root[1]), false)];
    out.scale = s.value(read(&|x| x.scale), false);
    // StykNowdz: its depth from its layer tweens as its place does.
    if o.depth != 0.0 || next.depth != 0.0 {
        out.depth = s.value(read(&|x| x.depth), false);
    }
    // StykNowdz: how much its bendy bones bend tweens too, never past straight or whole.
    if o.bend_amount != 1.0 || next.bend_amount != 1.0 {
        out.bend_amount = s.value(read(&|x| x.bend_amount), false).clamp(0.0, 1.0);
    }
    // An animation origin's pivot tweens (its offset too when either key has one); the root
    // follows it once the angles are known ([`correct_origins`]).
    if fig.origin.is_some()
        && let (Some(a), Some(b)) = (&o.origin, &next.origin)
    {
        let pivot = |k: fn(&crate::origin::PoseOrigin) -> f64| s.value(recs.map(|r| r.and_then(|x| x.origin.as_deref()).map(k)), false);
        let mut origin = crate::origin::PoseOrigin { x: pivot(|p| p.x), y: pivot(|p| p.y), ..Default::default() };
        if (0..2).any(|i| a.offset[i].is_some() || b.offset[i].is_some()) {
            let offset = |i: usize| s.value(recs.map(|r| r.map(|x| x.origin.as_deref().and_then(|p| p.offset[i]).unwrap_or(0.0))), false);
            origin.offset = [Some(offset(0)), Some(offset(1))];
        }
        out.origin = Some(Arc::new(origin));
    }
    out.transparency = if auto {
        s.value(read(&|x| x.transparency), false).round()
    } else {
        o.transparency + ((next.transparency - o.transparency) * t).trunc()
    };
    let n = fig.segments.len();
    // Each array is collected straight into the shared slice the object keeps (one allocation, not a vector and its copy).
    if o.lengths.is_some() || next.lengths.is_some() || s.legacy {
        let lengths: Arc<[f64]> = (0..n)
            .map(|i| {
                let base = fig.segments[i].length;
                let at = |r: Option<&Object>| r.map(|x| x.lengths.as_ref().map_or(base, |l| l.get(i).copied().unwrap_or(f64::NAN)));
                // A swap choice changes at the next key instead of growing or shrinking between them (StykNowdz).
                if fig.segments[i].pose_choice { at(Some(o)).unwrap_or(base) } else { s.value(used.map(at), false) }
            })
            .collect();
        out.lengths = Some(lengths);
    }
    if o.bends.is_some() || next.bends.is_some() || s.legacy {
        let bends: Arc<[f64]> = (0..n)
            .map(|i| {
                let base = fig.segments[i].bend;
                s.value(used.map(|r| r.map(|x| x.bends.as_ref().map_or(base, |l| l.get(i).copied().unwrap_or(f64::NAN)))), false)
            })
            .collect();
        out.bends = Some(bends);
    }
    // A figure with an animation origin tweens the angles of its original tree (`animationOriginLayout`
    // or its retained support graph) rather than of its construction tree.
    if let Some(origin) = fig.origin.as_deref() {
        let key_object = |k: usize| s.seq.keys.get(k).and_then(|f| f.frame.object(o.uid)).filter(|x| x.figure == o.figure);
        let sample = |read: &dyn Fn(&Object) -> f64, angular: bool| -> f64 {
            let values = recs.map(|r| r.map(read));
            if angular { s.angle(values, &|k| key_object(k).map(|x| read(x))) } else { s.value(values, false) }
        };
        match &origin.kind {
            crate::origin::Kind::Layout(layout) => out.angles = crate::origin::tween_layout(fig, layout, &out, &sample).into(),
            crate::origin::Kind::Support(support) => {
                let first = o.angles.clone();
                crate::origin::tween_support(fig, support, &first, &mut out, &sample);
            }
        }
        return finish_colors(s, o, next, &used, auto, out);
    }
    let plan = &fig.plan;
    let mut angles: Arc<[f64]> = (0..n).map(|i| o.angles.get(i).copied().unwrap_or(fig.segments[i].angle)).collect();
    let tweened = Arc::get_mut(&mut angles).expect("a slice made here has no other owner");
    for &i in &plan.order {
        if cancelled() { return out; }
        let i = i as usize;
        let parent = plan.parent[i];
        let relative_of = |x: &Object| -> f64 {
            let mut value = x.angles.get(i).copied().unwrap_or(fig.segments[i].angle);
            if parent != u32::MAX {
                let p = parent as usize;
                let ps = &fig.segments[p];
                value -= x.angles.get(p).copied().unwrap_or(ps.angle)
                    + match &x.bends {
                        Some(b) => b.get(p).copied().unwrap_or(f64::NAN),
                        None => ps.bend,
                    };
            }
            value
        };
        let relative = s.angle(used.map(|r| r.map(relative_of)), &|k| s.seq.keys.get(k).and_then(|f| f.frame.object(o.uid)).filter(|x| x.figure == o.figure).map(|x| relative_of(x)));
        tweened[i] = if parent == u32::MAX {
            relative
        } else {
            let p = parent as usize;
            let bend = match &out.bends {
                Some(b) => b[p],
                None => fig.segments[p].bend,
            };
            tweened[p] + bend + relative
        };
    }
    out.angles = angles;
    finish_colors(s, o, next, &used, auto, out)
}

/// The colour override of a tween, the last channel `tween_object` writes.
fn finish_colors(s: &Sampler, o: &Object, next: &Object, recs: &[Option<&Object>; 4], auto: bool, mut out: Object) -> Object {
    let t = s.t;
    out.color = color_tween(o.color, next.color, t);
    if auto {
        let mut color = 0u32;
        for shift in (0..32).step_by(8) {
            let component = |x: &Object| -> f64 {
                let raw = x.color;
                if shift < 24 && raw >> 24 == 0 {
                    let fallback = if o.color >> 24 != 0 { o.color } else { next.color };
                    return ((fallback >> shift) & 255) as f64;
                }
                ((raw >> shift) & 255) as f64
            };
            let v = s.value(recs.map(|r| r.map(component)), false).round() as i64;
            color |= ((v as u32) & 255) << shift;
        }
        out.color = color;
    }
    out
}

const FIXED: [&str; 2] = ["scene", "camera"];

impl Prepared {
    pub fn new(doc: Arc<Document>) -> Prepared {
        let native = Seq {
            keys: doc
                .keyframes
                .iter()
                .enumerate()
                .map(|(i, k)| KeyRef { frame: k.clone(), duration: k.duration, easing: k.easing, origin: Some(FrameRef::Keyframe(i)) })
                .collect(),
            version: doc.version,
            auto_easing: doc.auto_easing,
            ticks: Vec::new(),
        };
        let mut rows = native_timeline(&doc);
        let clip_end = doc.camera_motion.iter().map(|c| c.start + c.duration).fold(0.0, f64::max) as u32;
        let channels = doc.animation.as_ref().map(|animation| crate::channels::Compiled::new(&doc, animation));
        let mut tracks = HashMap::new();
        let mut imported = HashMap::new();
        let mut patches: HashMap<(String, u32), std::sync::Mutex<Option<Arc<Seq>>>> = HashMap::new();
        let mut patch_index = HashMap::new();
        if let Some(sheet) = &doc.sheet {
            rows.retain(|r| r.start < sheet.duration);
            for r in rows.iter_mut() {
                r.count = r.count.min(sheet.duration - r.start);
            }
            if let Some(last) = rows.last_mut() {
                last.count = sheet.duration.max(clip_end) - last.start;
            }
            for (id, track) in &sheet.tracks {
                tracks.insert(id.clone(), Arc::new(pose_track(&doc, id, track)));
                imported.insert(id.clone(), track.keys.iter().any(|k| matches!(k.value, SheetValue::SourceTick(_))));
                let mut replaced = std::collections::HashSet::new();
                for patch in track.keys.iter().flat_map(|k| &k.movieclip_patches) {
                    if replaced.insert(patch.uid) {
                        patches.insert((id.clone(), patch.uid), Default::default());
                    }
                }
                patch_index.insert(id.clone(), Default::default());
            }
        } else if let Some(last) = rows.last_mut() {
            // A native timeline also lasts until the channels' last frame (`animationEndTick`).
            let end = clip_end.max(doc.animation.as_ref().map_or(0.0, |a| a.end.max(0.0)) as u32);
            last.count = last.count.max(end.saturating_sub(last.start));
        }
        let total_ticks = rows.last().map(|r| r.start + r.count).unwrap_or(0).max(1);
        // Effect channels can give a pose a stack it does not save.
        let has_vfx = crate::vfx::has_own_vfx(&doc)
            || doc.animation.as_ref().is_some_and(|a| a.vfx)
            || doc.figures.iter().any(|f| f.movieclip.as_ref().is_some_and(|clip| clip.prepared.has_vfx));
        let follow = crate::follow::Follow::new(&doc);
        let source = doc.movieclip_source.as_ref().map(|source| Arc::new(Prepared::new(source.document.clone())));
        let has_vfx = has_vfx || source.as_ref().is_some_and(|source| source.has_vfx);
        let sway = doc.figures.iter().filter_map(|figure| crate::sway::plan(figure, doc.fps).map(|plan| (figure.id, Arc::new(plan)))).collect();
        let billow = doc.figures.iter().filter(|figure| figure.mesh.as_ref().is_some_and(|mesh| mesh.billow.is_some())).map(|figure| figure.id).collect();
        let puffs = doc.figures.iter().filter(|figure| figure.mesh.as_ref().is_some_and(|mesh| !mesh.puffs.is_empty())).map(|figure| figure.id).collect();
        let cloth = doc.figures.iter().filter(|figure| figure.mesh.as_ref().is_some_and(|mesh| mesh.cloth.is_some())).map(|figure| figure.id).collect();
        let surging = doc.vfx_clips.as_ref().is_some_and(|clips| clips.clips.iter().any(|clip| clip.enabled && crate::vfx::moves_hair(clip)));
        let keyed_wind = doc.keyframes.iter().chain(doc.frame_sources.values()).any(|frame| frame.wind.is_some());
        let mut prepared = Prepared { doc, native, rows, total_ticks, has_vfx, tracks, imported, patches, patch_index, patch_seqs: Default::default(), presence: HashMap::new(), follow, channels, source,
            sway, sway_history: Default::default(), billow, puffs, cloth, cloth_ticks: Default::default(), surging, keyed_wind, calm: false, wind_ticks: Default::default() };
        prepared.presence = prepared.presence_index();
        prepared
    }

    /// The property channels the native timeline is evaluated with, compiled.
    pub(crate) fn channels(&self) -> Option<&crate::channels::Compiled> {
        self.channels.as_ref()
    }

    /// The pose track of a layer (or `scene`, `camera`) as a virtual native timeline.
    pub(crate) fn track(&self, id: &str) -> Option<&Seq> {
        self.tracks.get(id).map(|seq| &**seq)
    }

    fn has_clips(&self) -> bool {
        self.doc.figures.iter().any(|f| f.movieclip.is_some())
    }

    /// `presenceIndex`: membership is sampled once per interval between keys.
    fn presence_index(&self) -> HashMap<u32, Vec<(f64, f64, f64, f64)>> {
        let mut out: HashMap<u32, Vec<(f64, f64, f64, f64)>> = HashMap::new();
        if !self.has_clips() {
            return out;
        }
        let mut times: Vec<f64> = vec![0.0];
        match &self.doc.sheet {
            Some(sheet) => {
                times.push(sheet.duration as f64);
                for t in sheet.tracks.values() {
                    times.push(t.end as f64);
                    times.extend(t.keys.iter().map(|k| k.tick as f64));
                }
            }
            None => {
                for r in &self.rows {
                    times.push(r.start as f64);
                    times.push((r.start + r.count) as f64);
                }
                // Channel keys can change who is in the frame.
                for channel in self.doc.animation.iter().flat_map(|a| &a.channels) {
                    times.extend(channel.keys.iter().map(|k| k.tick));
                }
            }
        }
        times.sort_by(f64::total_cmp);
        times.dedup();
        let mut elapsed: HashMap<u32, f64> = HashMap::new();
        for w in times.windows(2) {
            let (start, end) = (w[0], w[1]);
            if end <= start {
                continue;
            }
            let frame = self.evaluate_raw(start, false);
            let mut members: Vec<(u32, Arc<MovieclipPlayback>)> = frame.continuations.clone();
            for o in &frame.objects {
                if let Some(p) = o.movieclip.as_ref().filter(|p| p.presence) {
                    members.retain(|(uid, _)| *uid != o.uid);
                    members.push((o.uid, p.clone()));
                }
            }
            for (uid, settings) in members {
                let rate = if settings.mode == MovieclipMode::Single { 0.0 } else { settings.speed };
                let spans = out.entry(uid).or_default();
                let e = elapsed.entry(uid).or_insert(0.0);
                match spans.last_mut() {
                    Some(last) if last.1 == start && last.3 == rate => last.1 = end,
                    _ => spans.push((start, end, *e, rate)),
                }
                *e += (end - start) * rate;
            }
        }
        out
    }

    /// `presenceElapsed(index, uid, tick)`: how long movieclip `uid` has played on the presence
    /// clock by `tick`, in document ticks at its speed.
    pub fn presence_elapsed(&self, uid: u32, tick: f64) -> f64 {
        let Some(spans) = self.presence.get(&uid) else { return 0.0 };
        let i = spans.partition_point(|s| s.0 <= tick);
        match i.checked_sub(1).map(|i| spans[i]) {
            Some((start, end, elapsed, rate)) => elapsed + (tick.min(end) - start).max(0.0) * rate,
            None => 0.0,
        }
    }

    /// `sampleMovieclipObjects`: chooses each instance's local clip time and
    /// removes instances that are not playing at this tick.
    /// A movieclip instance's local time at `tick` (`_movieclipSample`): `Some(None)`
    /// while it is not shown, `None` for a figure that is not a movieclip.
    pub(crate) fn clip_local(&self, object: &Object, tick: f64) -> Option<Option<f64>> {
        let doc = &self.doc;
        let clip = doc.figure(object.figure).and_then(|f| f.movieclip.clone())?;
        let default = MovieclipPlayback { start: 0.0, end: None, offset: 0.0, speed: 1.0, mode: MovieclipMode::Loop, presence: false, restarts: vec![] };
        let settings = object.movieclip.as_deref().cloned().unwrap_or(default);
        Some(if settings.presence && self.retained_source_time_at(tick).is_some() {
            object.clip_time
        } else if settings.presence {
            let time = if settings.mode == MovieclipMode::Single { 0.0 } else { self.presence_elapsed(object.uid, tick) };
            let s = MovieclipPlayback { start: 0.0, end: None, speed: 1.0, ..settings };
            movieclip_time(&clip, &s, time, doc.fps)
        } else {
            movieclip_time(&clip, &settings, tick, doc.fps)
        })
    }

    /// How many figures the sheet's keys replace with a movieclip's frames, how many of them have asked for their track, and how many
    /// different tracks that made (figures replaced the same way share one): a measurement and a test's witness.
    pub fn patch_tracks(&self) -> (usize, usize, usize) {
        let seqs = styk_doc::lock::spinning(&self.patch_seqs).len();
        (self.patches.len(), self.patches.values().filter(|cell| styk_doc::lock::spinning(cell).is_some()).count(), seqs)
    }

    /// The pose track of what replaces movieclip `uid` on layer `id` (`patchChannels`).
    ///
    /// Nothing here waits (the page's thread asks for tracks while workers do): a cache that is busy is skipped, the track is made again from what
    /// is not busy, and what is made is made with no lock held.
    pub(crate) fn patch_track(&self, id: &str, uid: u32) -> Option<Arc<Seq>> {
        let cell = self.patches.get(&(id.to_string(), uid))?;
        if let Some(seq) = styk_doc::lock::once(cell).and_then(|held| held.clone()) {
            return Some(seq);
        }
        let track = self.doc.sheet.as_ref()?.tracks.get(id)?;
        let index_cell = self.patch_index.get(id).expect("a layer with replacements has its index");
        let index = styk_doc::lock::once(index_cell).and_then(|held| held.clone()).unwrap_or_else(|| {
            let made = Arc::new(patch_index(track));
            if let Some(mut held) = styk_doc::lock::once(index_cell) {
                held.get_or_insert_with(|| made.clone());
            }
            made
        });
        let replaced = index.get(&uid).map(Vec::as_slice).unwrap_or(&[]);
        let key = (id.to_string(), replaced.to_vec());
        let shared = styk_doc::lock::once(&self.patch_seqs).and_then(|seqs| seqs.get(&key).cloned());
        let seq = shared.unwrap_or_else(|| {
            let made = Arc::new(patch_track(&self.doc, track, replaced));
            match styk_doc::lock::once(&self.patch_seqs) {
                Some(mut seqs) => seqs.entry(key).or_insert(made).clone(),
                None => made,
            }
        });
        if let Some(mut held) = styk_doc::lock::once(cell) {
            held.get_or_insert_with(|| seq.clone());
        }
        Some(seq)
    }

    /// One layer's own frame at `tick`, movieclip replacements applied (`sample(id)`).
    pub(crate) fn layer_frame(&self, id: &str, tick: f64) -> Option<Frame> {
        self.sample_track(id, tick).map(|(frame, _)| frame)
    }

    /// The frame before movieclips are sampled and layers ordered (`sampleLayerSheet`
    /// or the native tween), for the record view.
    pub(crate) fn raw_cancellable(&self, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
        if cancelled() { return None; }
        let frame = self.evaluate_raw_checked(tick, false, cancelled);
        (!cancelled()).then_some(frame)
    }

    fn apply_movieclips(&self, frame: &mut Frame, tick: f64) { self.apply_movieclips_checked(frame, tick, &|| false); }
    fn apply_movieclips_checked(&self, frame: &mut Frame, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) {
        if !self.has_clips() {
            return;
        }
        let doc = &self.doc;
        let mut hidden = false;
        for object in frame.objects.iter_mut() {
            if cancelled() { return; }
            let Some(local) = self.clip_local(object, tick) else { continue };
            hidden |= local.is_none();
            Arc::make_mut(object).clip_time = local;
        }
        if !hidden {
            return;
        }
        let keep: Vec<bool> = frame.objects.iter().map(|o| doc.figure(o.figure).and_then(|f| f.movieclip.as_ref()).is_none() || o.clip_time.is_some()).collect();
        let mut remap = vec![u32::MAX; keep.len()];
        let mut next = 0u32;
        for (i, &k) in keep.iter().enumerate() {
            if k {
                remap[i] = next;
                next += 1;
            }
        }
        let mut objects = Vec::with_capacity(next as usize);
        let mut origins = Vec::with_capacity(next as usize);
        // A figure joined to an instance that left the frame comes loose where the whole
        // frame had it, built once (`resolveGeometry` of `sampleMovieclipObjects`).
        let mut loose: Option<crate::geometry::Scene> = None;
        for (i, o) in frame.objects.iter().enumerate() {
            if cancelled() { return; }
            if !keep[i] {
                continue;
            }
            let mut o = o.clone();
            if let Some(j) = o.join {
                let target = remap.get(j.slot as usize).copied().unwrap_or(u32::MAX);
                if target == u32::MAX {
                    let scene = loose.get_or_insert_with(|| crate::geometry::build(doc, frame));
                    let root = scene.objects.get(i).filter(|g| g.resolved).map(|g| g.root);
                    let detached = Arc::make_mut(&mut o);
                    detached.join = None;
                    if let Some(root) = root {
                        detached.root = root;
                    }
                } else {
                    Arc::make_mut(&mut o).join = Some(Join { slot: target, handle: j.handle });
                }
            }
            objects.push(o);
            origins.push(frame.origins.get(i).cloned().flatten());
        }
        frame.draw_order = frame.draw_order.iter().filter(|&&s| keep[s as usize]).map(|&s| remap[s as usize]).collect();
        frame.objects = objects;
        frame.origins = origins;
    }

    /// Poses each figure with swaying bones as keyed plus the sway the ticks before give it ([`crate::sway`]); false when
    /// cancelled. Between two ticks (slow motion) it is on its way from the sway of one to the other's.
    fn apply_sway(&self, frame: &mut Frame, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> bool {
        let Some(here) = self.sway_offsets(frame, tick.floor(), cancelled) else { return false };
        let part = tick - tick.floor();
        let next = if part > 0.0 {
            let Some(next) = self.sway_offsets(frame, tick.floor() + 1.0, cancelled) else { return false };
            next
        } else { Vec::new() };
        for slot in 0..frame.objects.len() {
            let at = |list: &[(usize, Vec<f64>)]| list.iter().find(|(s, _)| *s == slot).map(|(_, offsets)| offsets.clone());
            let offsets = match (at(&here), at(&next)) {
                (here, None) if part == 0.0 => here,
                (None, None) => None,
                (here, next) => {
                    let count = here.as_ref().or(next.as_ref()).map_or(0, Vec::len);
                    let of = |list: &Option<Vec<f64>>, i: usize| list.as_ref().and_then(|l| l.get(i).copied()).unwrap_or(0.0);
                    Some((0..count).map(|i| of(&here, i) + (of(&next, i) - of(&here, i)) * part).collect())
                }
            };
            let Some(offsets) = offsets else { continue };
            let Some(plan) = self.sway.get(&frame.objects[slot].figure).cloned() else { continue };
            let object = Arc::make_mut(&mut frame.objects[slot]);
            keep_unswayed(object);
            let mut angles = object.angles.to_vec();
            crate::sway::apply(&plan, &offsets, &mut angles);
            object.angles = angles.into();
        }
        true
    }

    /// The sway of each figure of `frame` that has any on tick `now`, by slot; `None` when cancelled.
    fn sway_offsets(&self, frame: &Frame, now: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Vec<(usize, Vec<f64>)>> {
        if !(now >= 1.0) {
            return Some(Vec::new());
        }
        let now = now as u32;
        let mut swayed = self.baked_sway_blown(frame, now);
        let swaying: Vec<(usize, Arc<crate::sway::Plan>)> = frame.objects.iter().enumerate().filter(|(_, o)| !o.sway_baked).filter_map(|(i, o)| self.sway.get(&o.figure).map(|plan| (i, plan.clone()))).collect();
        if swaying.is_empty() {
            return Some(swayed);
        }
        let window = swaying.iter().map(|(_, plan)| plan.window).max().unwrap_or(0) as u32;
        let first = now.saturating_sub(window);
        let mut ticks = Vec::with_capacity((now - first) as usize);
        for before in first..now {
            ticks.push(self.sway_tick(before, cancelled)?);
        }
        for (slot, plan) in swaying {
            let object = &frame.objects[slot];
            let uid = object.uid;
            let (airs, history): (Vec<[f64; 2]>, Vec<crate::sway::Sample>) = ticks.iter().filter_map(|keyed| keyed.iter().find(|(u, _, _, _)| *u == uid).map(|(_, root, angles, air)| (*air, crate::sway::Sample { root: *root, angles: angles.clone() }))).unzip();
            let air = |j: usize| airs.get(j).copied().unwrap_or([0.0, 0.0]);
            let from_start = first == 0 && history.len() == ticks.len();
            let offsets = crate::sway::offsets(&plan, &history, object.scale, object.image_text_flags, from_start, &air);
            if offsets.iter().any(|&o| o != 0.0) {
                swayed.push((slot, offsets));
            }
        }
        Some(swayed)
    }

    /// The wind on a figure whose sway was baked into its keys ([`crate::sway`]), by slot: the keys hold the swing its moves give
    /// it, and the scene's wind still blows its swaying bones live, as if the figure stood as it does now over the ticks
    /// before (so its own moves are not swung twice). Bakes are made without the wind, so it is never counted twice either.
    fn baked_sway_blown(&self, frame: &Frame, now: u32) -> Vec<(usize, Vec<f64>)> {
        let mut blown = Vec::new();
        if !self.windy() {
            return blown;
        }
        for (slot, object) in frame.objects.iter().enumerate().filter(|(_, object)| object.sway_baked) {
            let Some(plan) = self.sway.get(&object.figure) else { continue };
            let first = now.saturating_sub(plan.window as u32);
            let still = crate::sway::Sample { root: [0.0, 0.0], angles: object.angles.clone() };
            let history = vec![still; (now - first) as usize];
            let root = object.root;
            let air = |j: usize| self.air((first as usize + j) as f64, root);
            let offsets = crate::sway::offsets(plan, &history, object.scale, object.image_text_flags, false, &air);
            if offsets.iter().any(|&o| o != 0.0) {
                blown.push((slot, offsets));
            }
        }
        blown
    }

    /// The same document without its wind, for what is worked out of the animation alone (baking sway into keys).
    pub fn without_wind(&self) -> Option<Prepared> {
        if !self.windy() {
            return None;
        }
        let mut still = Prepared::new(self.doc.clone());
        still.calm = true;
        Some(still)
    }

    /// Whether any wind may blow in the document: its own, or one a Scene key sets.
    fn windy(&self) -> bool {
        !self.calm && (self.doc.wind.is_some() || self.keyed_wind)
    }

    /// The wind on `tick` ([`crate::wind`]): what the Scene key there sets, or the document's.
    pub fn wind_on(&self, tick: f64) -> Option<crate::wind::Wind> {
        if !self.windy() {
            return None;
        }
        if !self.keyed_wind {
            return self.doc.wind;
        }
        let tick = if tick.is_finite() { tick.max(0.0) } else { 0.0 };
        let keyed = if self.doc.sheet.is_some() {
            if let Some(known) = styk_doc::lock::once(&self.wind_ticks).and_then(|winds| winds.get(&tick.to_bits()).copied()) {
                return known;
            }
            let keyed = self.sample_track_checked("scene", tick, &|| false, None).and_then(|(frame, _)| frame.wind);
            let wind = keyed.unwrap_or(self.doc.wind);
            if let Some(mut winds) = styk_doc::lock::once(&self.wind_ticks) {
                if winds.len() >= SWAY_TICKS {
                    winds.clear();
                }
                winds.insert(tick.to_bits(), wind);
            }
            return wind;
        } else {
            let (index, _) = row_at(&self.rows, tick);
            self.native.keys.get(index).and_then(|key| key.frame.wind)
        };
        keyed.unwrap_or(self.doc.wind)
    }

    /// The air's speed on `tick` at `point` of the stage (stage pixels a tick): the wind there, as much of it as reaches
    /// that far from where it blows from.
    pub fn air(&self, tick: f64, point: [f64; 2]) -> [f64; 2] {
        let Some(wind) = self.wind_on(tick) else { return [0.0, 0.0] };
        let [x, y] = wind.at(tick);
        let share = self.doc.wind_spot.map_or(1.0, |spot| spot.share(point, wind.angle));
        [x * share, y * share]
    }

    /// Gives each pose of a figure that sheds puffs where it stood on the ticks before ([`crate::puffs`]); false when
    /// cancelled.
    fn apply_puffs(&self, frame: &mut Frame, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> bool {
        let now = tick.floor();
        if !(now >= 0.0) || !frame.objects.iter().any(|o| self.puffs.contains(&o.figure)) {
            return true;
        }
        let between = tick > now;
        let now = now as u32;
        let first = now.saturating_sub(crate::puffs::WINDOW as u32);
        let mut ticks = Vec::with_capacity((now - first) as usize + 1);
        for before in first..now + between as u32 {
            let Some(keyed) = self.sway_tick(before, cancelled) else { return false };
            ticks.push(keyed);
        }
        for object in frame.objects.iter_mut().filter(|o| self.puffs.contains(&o.figure)) {
            let uid = object.uid;
            // Ticks the figure was not on the stage leave it where it was first seen.
            let (mut roots, mut airs): (Vec<[f64; 2]>, Vec<[f64; 2]>) = ticks.iter().filter_map(|keyed| keyed.iter().find(|(u, _, _, _)| *u == uid).map(|(_, root, _, air)| (*root, *air))).unzip();
            roots.push(object.root);
            airs.push(self.air(tick, object.root));
            Arc::make_mut(object).puffs = Some(Arc::new(crate::puffs::Puffs { tick, roots: roots.into(), air: airs.into() }));
        }
        true
    }

    /// Gives each pose of a figure with cloth its cloth on the ticks before ([`crate::cloth`]); false when cancelled.
    fn apply_cloth(&self, frame: &mut Frame, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> bool {
        let now = tick.floor();
        let uids: Vec<u32> = frame.objects.iter().filter(|o| self.cloth.contains(&o.figure)).map(|o| o.uid).collect();
        if !(now >= 1.0) || uids.is_empty() {
            return true;
        }
        // Between two ticks (slow motion) the cloth has been through the one before, and is part of a step on.
        let part = tick - now;
        let now = now as u32 + (part > 0.0) as u32;
        let first = now.saturating_sub(crate::cloth::WINDOW as u32);
        let mut held: HashMap<u32, Vec<Arc<crate::cloth::ClothTick>>> = HashMap::new();
        for before in first..now {
            let known: Option<Vec<(u32, Option<Arc<crate::cloth::ClothTick>>)>> = styk_doc::lock::once(&self.cloth_ticks).and_then(|cache| uids.iter().map(|&u| cache.get(&(before, u)).map(|t| (u, t.clone()))).collect());
            let ticks = match known {
                Some(ticks) => ticks,
                None => {
                    let raw = self.evaluate_raw_checked(before as f64, false, cancelled);
                    if cancelled() { return false; }
                    let made: Vec<(u32, Option<Arc<crate::cloth::ClothTick>>)> = uids.iter().map(|&u| (u, raw.objects.iter().position(|o| o.uid == u).and_then(|slot| crate::geometry::cloth_input(&self.doc, &raw, slot)))).collect();
                    if let Some(mut cache) = styk_doc::lock::once(&self.cloth_ticks) {
                        if cache.len() >= 4096 {
                            cache.clear();
                        }
                        for (u, t) in &made {
                            cache.insert((before, *u), t.clone());
                        }
                    }
                    made
                }
            };
            for (u, t) in ticks {
                if let Some(t) = t {
                    held.entry(u).or_default().push(t);
                }
            }
        }
        let gravity = crate::cloth::gravity(self.doc.fps);
        for object in frame.objects.iter_mut().filter(|o| self.cloth.contains(&o.figure)) {
            let ticks = held.remove(&object.uid).unwrap_or_default();
            // The air each tick before stood in, and the one shown: the ticks are the last ones before it.
            let count = ticks.len();
            let air: Vec<[f64; 2]> = ticks.iter().enumerate().map(|(j, t)| self.air(now as f64 - (count - j) as f64, t.root)).chain(std::iter::once(self.air(now as f64, object.root))).collect();
            Arc::make_mut(object).cloth = Some(Arc::new(crate::cloth::ClothHistory { ticks, gravity, air: air.into(), part: if part > 0.0 { part } else { 1.0 } }));
        }
        true
    }

    /// Gives each pose of a 3D model what an aura or lightning on it does with its hair and cape now ([`crate::surge`]): the
    /// strongest, where it has several.
    fn apply_surge(&self, frame: &mut Frame, tick: f64) {
        let Some(clips) = self.doc.vfx_clips.as_ref() else { return };
        for slot in 0..frame.objects.len() {
            let object = &frame.objects[slot];
            let mut strongest: Option<crate::vfx::Moving> = None;
            for clip in clips.of(object.uid).filter(|clip| clip.enabled) {
                for moving in crate::vfx::moving_hair(clip, tick) {
                    if strongest.as_ref().is_none_or(|s| s.now.strength() < moving.now.strength()) {
                        strongest = Some(moving);
                    }
                }
            }
            let Some(moving) = strongest.filter(|m| m.now.strength() > 1e-4) else { continue };
            let figure = object.figure_override.as_ref().or_else(|| self.doc.figure(object.figure));
            let Some(plan) = figure.and_then(|f| f.mesh.as_ref()).and_then(|mesh| mesh.surges.of(mesh, moving.hair, moving.cape)) else { continue };
            let now = crate::surge::Now { phase: moving.now.phase + object.uid as f64 * 0.7, ..moving.now };
            Arc::make_mut(&mut frame.objects[slot]).surge = Some(Arc::new(crate::surge::Surge { plan, now }));
        }
    }

    /// What the swaying figures were keyed to on `tick`, from the cache or evaluated; `None` when cancelled.
    fn sway_tick(&self, tick: u32, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<SwayTick> {
        if let Some(held) = styk_doc::lock::once(&self.sway_history).and_then(|history| history.get(&tick).cloned()) {
            return Some(held);
        }
        let raw = self.evaluate_raw_checked(tick as f64, false, cancelled);
        if cancelled() { return None; }
        let keyed: SwayTick = raw.objects.iter().filter(|o| self.sway.contains_key(&o.figure) || self.puffs.contains(&o.figure)).map(|o| (o.uid, o.root, o.angles.clone(), self.air(tick as f64, o.root))).collect();
        if let Some(mut history) = styk_doc::lock::once(&self.sway_history) {
            if history.len() >= SWAY_TICKS {
                history.clear();
            }
            history.insert(tick, keyed.clone());
        }
        Some(keyed)
    }

    /// Whether the figure `figure` has swaying bones ([`crate::sway`]).
    pub fn sways(&self, figure: u32) -> bool {
        self.sway.contains_key(&figure)
    }

    /// The editor's frame at an integer (or fractional) tick.
    pub fn evaluate(&self, tick: f64) -> Frame {
        self.evaluate_with(tick, false)
    }

    /// A cancellable worker query. Partial frames are discarded before any caller can adopt them.
    pub fn evaluate_cancellable(&self, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
        if cancelled() { return None; }
        let frame = self.evaluate_raw_checked(tick, false, cancelled);
        if cancelled() { return None; }
        self.finish_frame_checked(frame, tick, false, cancelled)
    }

    /// Movieclip sources sample their rows at fractional local times.
    pub fn evaluate_clip(&self, tick: f64) -> Frame {
        self.evaluate_with(tick, true)
    }

    pub(crate) fn evaluate_clip_cancellable(&self, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
        let frame = self.evaluate_raw_checked(tick, true, cancelled);
        self.finish_frame_checked(frame, tick, true, cancelled)
    }

    fn evaluate_with(&self, tick: f64, fractional: bool) -> Frame {
        self.finish_frame(self.evaluate_raw(tick, fractional), tick, fractional)
    }

    fn finish_frame(&self, frame: Frame, tick: f64, fractional: bool) -> Frame {
        self.finish_frame_checked(frame, tick, fractional, &|| false).expect("uncancelled frame")
    }
    fn finish_frame_checked(&self, mut frame: Frame, tick: f64, fractional: bool, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
        if cancelled() { return None; }
        // What the figures say (StykNowdz): their mouths over their faces as keyed.
        let spoken = self.spoken_faces(&frame, tick);
        crate::lip_sync::show(&mut frame, spoken);
        // Swaying bones (StykNowdz) on the timeline's own ticks; a movieclip's frames sway with the instance that shows them.
        if !fractional && !self.sway.is_empty() && !self.apply_sway(&mut frame, tick, cancelled) { return None; }
        // Billowing surfaces (StykNowdz) churn at the frame's time; each such pose is its own, so nothing drawn for
        // another tick is reused for it.
        if !fractional && !self.puffs.is_empty() && !self.apply_puffs(&mut frame, tick, cancelled) { return None; }
        if !fractional && !self.cloth.is_empty() && !self.apply_cloth(&mut frame, tick, cancelled) { return None; }
        if self.surging { self.apply_surge(&mut frame, tick); }
        if !self.billow.is_empty() {
            let time = tick / if self.doc.fps.is_finite() && self.doc.fps > 0.0 { self.doc.fps } else { 24.0 };
            for object in frame.objects.iter_mut().filter(|o| self.billow.contains(&o.figure)) {
                Arc::make_mut(object).billow_time = time;
            }
        }
        self.apply_movieclips_checked(&mut frame, tick, cancelled);
        if cancelled() { return None; }
        apply_layer_order(&self.doc, &mut frame);
        // Where the camera travels (`cameraTravelAt`, follow clips included) moves parallax
        // layers; camera-motion impulses shake the finished shot on top of it. A movieclip's
        // own frame is drawn with its instance's camera and parallax, never its own.
        let travel = if fractional { frame.camera } else { self.travel(frame.camera, tick) };
        if cancelled() { return None; }
        if !fractional {
            frame.parallax = crate::parallax::resolve(&self.doc, &frame, travel.as_ref());
        }
        if !self.doc.camera_motion.is_empty() {
            frame.camera = crate::camera::at_time(travel, &self.doc.camera_motion, tick, self.doc.fps);
        }
        if cancelled() { return None; }
        if self.has_vfx {
            let mut export_vfx = Vec::new();
            frame.vfx = self.frame_vfx(&frame, &mut export_vfx);
            frame.export_vfx = export_vfx;
        }
        if cancelled() { None } else { Some(frame) }
    }

    /// The effects to draw for an evaluated `frame`: the document's own clips sampled at its tick, or, in the crop of a
    /// movieclip whose effect clips are its retained source's, the source's at the source tick the frame was taken at
    /// (`vfxRenderFrame`). `export` receives the metadata of export's `hasDrawableVfx`.
    pub fn frame_vfx(&self, frame: &Frame, export: &mut Vec<bool>) -> Option<Arc<crate::vfx::FrameVfx>> {
        if self.doc.vfx_clips.is_none()
            && let (Some(source), Some(source_tick)) = (self.retained_effect_source(), frame.retained_vfx_tick)
        {
            let mut timed = frame.clone();
            timed.tick = source_tick;
            crate::vfx::frame::inherited_filters(source, &timed, export)
        } else {
            crate::vfx::frame::evaluate_for_export(&self.doc, frame, export)
        }
    }

    fn retained_effect_source(&self) -> Option<&Document> {
        let source = self.source.as_ref()?;
        if source.doc.vfx_clips.is_some() { Some(&source.doc) } else { source.retained_effect_source() }
    }

    /// `cameraTravelAt`: where the camera is at `tick`, the authored `camera` moved by the
    /// follow clips there.
    pub fn travel(&self, camera: Option<Camera>, tick: f64) -> Option<Camera> {
        match &self.follow {
            Some(follow) => follow.travel(camera, tick),
            None => camera,
        }
    }

    /// Reads the follow paths workers have already published, without evaluating or shaping
    /// a frame. The outer `None` means an active path is cold; `Some(None)` is ready with no
    /// camera. Interactive hosts must refuse or defer a cold query rather than call `travel`.
    pub fn travel_ready(&self, camera: Option<Camera>, tick: f64) -> Option<Option<Camera>> {
        match &self.follow {
            Some(follow) => follow.travel_ready(camera, tick),
            None => Some(camera),
        }
    }

    /// The figures of the frame at `tick` and the authored camera: what a follow camera
    /// samples (no effects, camera motion or parallax).
    pub(crate) fn evaluate_figures(&self, tick: f64) -> Frame {
        let mut frame = self.evaluate_raw(tick, false);
        self.apply_movieclips(&mut frame, tick);
        apply_layer_order(&self.doc, &mut frame);
        frame
    }

    fn evaluate_raw(&self, tick: f64, fractional: bool) -> Frame { self.evaluate_raw_checked(tick, fractional, &|| false) }
    fn evaluate_raw_checked(&self, tick: f64, fractional: bool, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
        if cancelled() { return Frame::default(); }
        let mut frame = if self.doc.sheet.is_some() {
            self.sample_sheet_checked(tick, cancelled).unwrap_or_default()
        } else if fractional {
            let (index, t) = row_at_fraction(&self.rows, tick);
            self.native_interval_checked(index, t, tick, cancelled)
        } else {
            let (index, mut t) = row_at(&self.rows, tick);
            // A one-tick row holds its pose, but where slow motion shows moments between two ticks it is on its way to the next.
            if tick.fract() != 0.0 && self.rows.get(index).is_some_and(|row| row.count == 1 && tick < row.start as f64 + 1.0) && self.doc.camera_motion.iter().any(|clip| clip.kind == crate::slow::KIND && clip.enabled) {
                t = tick.fract();
            }
            self.native_interval_checked(index, t, tick, cancelled)
        };
        frame.tick = tick;
        frame
    }

    /// The native timeline at an absolute (possibly fractional) tick, its property
    /// channels applied: the frame itself, or what a layer sheet's imported keys sample
    /// (`sampleLegacy`, whose channels are the sheet's `legacyAnimation`).
    pub fn native_at(&self, tick: f64) -> Frame {
        let (index, t) = row_at(&self.rows, tick);
        self.native_interval(index, t, tick)
    }

    // Imported sheet keys call sampleLegacy with an explicit interval ratio even
    // inside one-tick rows. Ordinary paused native playback keeps row_at's rule.
    fn native_at_fraction(&self, tick: f64) -> Frame { self.native_at_fraction_checked(tick, &|| false) }
    fn native_at_fraction_checked(&self, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
        let (index, ratio) = row_at_fraction(&self.rows, tick);
        self.native_interval_checked(index, ratio, tick, cancelled)
    }

    fn native_interval(&self, index: usize, ratio: f64, tick: f64) -> Frame {
        self.native_interval_checked(index, ratio, tick, &|| false)
    }
    fn native_interval_checked(&self, index: usize, ratio: f64, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
        let frame = self.native_frame_checked(index, ratio, cancelled);
        if cancelled() { return Frame::default(); }
        self.with_channels(frame, tick, cancelled)
    }

    /// The absolute source time corresponding to a local native key interval.
    pub(crate) fn retained_source_time(&self, index: usize, t: f64) -> Option<f64> {
        let source = self.doc.movieclip_source.as_ref()?;
        let start = source.ticks.get(index).copied().flatten()?;
        let finish = source
            .ticks
            .get(index + 1)
            .copied()
            .flatten()
            .unwrap_or(start + self.rows.get(index).map_or(1.0, |row| row.count as f64));
        Some(start + (finish - start) * t.clamp(0.0, 1.0))
    }

    fn retained_source_time_at(&self, tick: f64) -> Option<f64> {
        if self.doc.sheet.is_some() {
            return None;
        }
        let (index, t) = row_at_fraction(&self.rows, tick);
        self.retained_source_time(index, t)
    }

    fn native_frame_checked(&self, index: usize, t: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
        let (Some(source), Some(source_tick)) = (&self.source, self.retained_source_time(index, t))
        else {
            return evaluate_interval_checked(&self.doc, &self.native, index, t, false, None, cancelled);
        };
        let mut frame = source.evaluate_raw_checked(source_tick, true, cancelled);
        if source.doc.vfx_clips.is_some() { frame.retained_vfx_tick = Some(source_tick); }
        // Source clocks are sampled before the local crop restores its presence
        // offsets, as evaluatedFrame does for retained samples. Hidden instances
        // stay present here; apply_movieclips owns visibility filtering.
        for object in &mut frame.objects {
            if cancelled() { return Frame::default(); }
            let time = source.clip_local(object, source_tick);
            if let Some(time) = time {
                Arc::make_mut(object).clip_time = time;
            }
            if let Some(local) = self
                .doc
                .keyframes
                .get(index)
                .and_then(|key| key.object(object.uid))
                .filter(|local| local.movieclip.as_ref().is_some_and(|p| p.presence))
            {
                Arc::make_mut(object).movieclip = local.movieclip.clone();
            }
        }
        apply_layer_order(&source.doc, &mut frame);
        frame
    }

    /// `composePoseChannels` then `composeAnimationChannels` at `tick`.
    fn with_channels(&self, frame: Frame, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Frame {
        match &self.channels {
            Some(channels) => channels.compose_checked(&self.doc, frame, tick, cancelled),
            None => frame,
        }
    }

    /// Keyframe index whose start is exactly `tick`, if any (native timelines).
    pub fn key_at(&self, tick: u32) -> Option<usize> {
        self.rows.iter().position(|r| r.start == tick && r.count > 0)
    }

    pub fn key_ticks(&self) -> Vec<u32> {
        if let Some(sheet) = &self.doc.sheet {
            let mut ticks: Vec<u32> = sheet.tracks.values().flat_map(|t| t.keys.iter().map(|k| k.tick)).filter(|&t| t < sheet.duration).collect();
            ticks.push(0);
            ticks.sort_unstable();
            ticks.dedup();
            return ticks;
        }
        self.rows.iter().filter(|r| r.count > 0).map(|r| r.start).collect()
    }

    /// `sample(id)` in `sampleLayerSheet`: the layer's own pose, then the movieclip
    /// frames its key replaces; with what the editor's frame object is (see [`Sampled`]).
    fn sample_track(&self, id: &str, tick: f64) -> Option<(Frame, Sampled)> { self.sample_track_checked(id, tick, &|| false, None) }
    fn sample_track_checked(&self, id: &str, tick: f64, cancelled: &(dyn Fn() -> bool + Sync), sources: Option<&SourceSamples>) -> Option<(Frame, Sampled)> {
        if cancelled() { return None; }
        let track = self.doc.sheet.as_ref()?.tracks.get(id)?;
        let sampled = self.sample_base_checked(id, track, tick, cancelled, sources);
        if tick >= track.end as f64 {
            return sampled;
        }
        let (mut frame, mut identity) = match sampled {
            Some((frame, identity)) => (Some(frame), identity),
            None => (None, Sampled::Track),
        };
        // Replacements are read from every key, the patch-only ones included.
        let at = track.keys.partition_point(|k| k.tick as f64 <= tick);
        let Some(key) = at.checked_sub(1).map(|i| &track.keys[i]) else { return frame.map(|frame| (frame, identity)) };
        let next = track.keys.get(at);
        let held = key.easing.map(|e| e.mode) == Some(EasingMode::Constant);
        // The figures the next key replaces too: read once, not once for each figure this key replaces.
        let continuing: Option<std::collections::HashSet<u32>> = next.filter(|_| !held && !key.movieclip_patches.is_empty()).map(|n| n.movieclip_patches.iter().map(|p| p.uid).collect());
        for patch in &key.movieclip_patches {
            if cancelled() { return None; }
            let source = |fid: &Arc<str>| {
                let key = self.doc.pose_source(fid)?;
                Some(frame_of(&KeyRef { frame: key.clone(), duration: 1, easing: None, origin: Some(FrameRef::Source(fid.clone())) }))
            };
            // Consecutive replacements of one movieclip tween like any pose track.
            let tweened = !held && continuing.as_ref().is_some_and(|uids| uids.contains(&patch.uid));
            let replacement = match tweened.then(|| self.patch_track(id, patch.uid)).flatten() {
                Some(seq) => sample_pose_track_checked(&self.doc, &seq, tick, None, cancelled),
                None => source(&patch.frame_id),
            };
            let Some(replacement) = replacement else { continue };
            let base = frame.take().unwrap_or_else(|| match self.doc.keyframes.first() {
                Some(first) => Frame { objects: vec![], draw_order: vec![], origins: vec![], continuations: vec![], ..frame_of(&KeyRef { frame: first.clone(), duration: 1, easing: None, origin: None }) },
                None => Frame::default(),
            });
            frame = Some(self.replace_movieclip_frame(base, patch, replacement));
            identity = Sampled::Track;
        }
        frame.map(|frame| (frame, identity))
    }

    /// `replaceMovieclipFrame`: the objects of `replacement` take the place of the
    /// movieclip `patch.uid` in `base`, in its place in the draw order.
    fn replace_movieclip_frame(&self, base: Frame, patch: &crate::doc::MovieclipPatch, replacement: Frame) -> Frame {
        let removed = patch.uid;
        let added: std::collections::HashSet<u32> = replacement.objects.iter().map(|o| o.uid).collect();
        let uid_at = |frame: &Frame, slot: u32| frame.objects.get(slot as usize).map(|o| o.uid);
        let order_of = |frame: &Frame| -> Vec<u32> { frame.draw_order.iter().filter_map(|&slot| uid_at(frame, slot)).collect() };
        // Each kept object with where it was authored and the uid it joins.
        let mut members: Vec<(Arc<Object>, Option<(FrameRef, u32)>, Option<u32>)> = Vec::new();
        let mut geometry = None;
        for (slot, object) in base.objects.iter().enumerate() {
            if object.uid == removed || added.contains(&object.uid) {
                continue;
            }
            let mut object = object.clone();
            let mut origin = base.origins.get(slot).cloned().flatten();
            let mut parent = None;
            if let Some(join) = object.join {
                let target = uid_at(&base, join.slot);
                if target == Some(removed) && patch.replacement_uid.is_some() {
                    parent = patch.replacement_uid;
                } else if target == Some(removed) {
                    // Nothing replaces what it was joined to: it stays where the join held it.
                    let scene = geometry.get_or_insert_with(|| crate::geometry::build(&self.doc, &base));
                    let loose = Arc::make_mut(&mut object);
                    if let Some(placed) = scene.objects.iter().find(|g| g.slot == slot as u32 && g.resolved) {
                        loose.root = placed.root;
                    }
                    loose.join = None;
                    origin = None;
                } else {
                    parent = target;
                }
            }
            members.push((object, origin, parent));
        }
        for (slot, object) in replacement.objects.iter().enumerate() {
            let parent = object.join.and_then(|join| uid_at(&replacement, join.slot));
            members.push((object.clone(), replacement.origins.get(slot).cloned().flatten(), parent));
        }
        let previous = order_of(&base);
        let anchor = previous.iter().position(|&uid| uid == removed);
        let mut order: Vec<u32> = previous.iter().copied().filter(|uid| *uid != removed && !added.contains(uid)).collect();
        let mut insertion = anchor.map_or(order.len(), |anchor| anchor.min(order.len()));
        if let (None, Some(index), Some(layers)) = (anchor, patch.order_index, &self.doc.layers) {
            let layer = layers.layer_of(removed);
            let siblings: Vec<usize> = order.iter().enumerate().filter(|(_, uid)| layers.layer_of(**uid) == layer).map(|(at, _)| at).collect();
            insertion = match (siblings.get(index as usize), siblings.last()) {
                (Some(&at), _) => at,
                (None, Some(&last)) => last + 1,
                (None, None) => order.len(),
            };
        }
        order.splice(insertion..insertion, order_of(&replacement));
        // `normalizeFrame`: slots follow unique ids.
        members.sort_by_key(|(object, _, _)| object.uid as i32);
        let slots: HashMap<u32, u32> = members.iter().enumerate().map(|(slot, (object, _, _))| (object.uid, slot as u32)).collect();
        let mut objects = Vec::with_capacity(members.len());
        let mut origins = Vec::with_capacity(members.len());
        for (mut object, mut origin, parent) in members {
            if let Some(join) = object.join {
                let rejoined = parent.and_then(|uid| slots.get(&uid)).map(|&slot| Join { slot, handle: join.handle });
                if rejoined != object.join {
                    Arc::make_mut(&mut object).join = rejoined;
                    origin = None;
                }
            }
            objects.push(object);
            origins.push(origin);
        }
        let mut continuations: Vec<_> =
            base.continuations.iter().filter(|(uid, _)| *uid != removed && !replacement.continuations.iter().any(|(other, _)| other == uid)).cloned().collect();
        continuations.extend(replacement.continuations.iter().cloned());
        Frame { objects, origins, continuations, draw_order: order.iter().filter_map(|uid| slots.get(uid).copied()).collect(), ..base }
    }

    /// `sourceAt(time)`: the native timeline at `time`, which the keys of an imported layer stand for. One evaluation of the sheet
    /// asks for it once for the scene, once for the camera and once for each imported layer, all at the same time when their keys
    /// are the same: it is evaluated once for all of them (`sources`), as the editor's `sampleLayerSheet` keeps it. Evaluation is a
    /// pure function of the document and the time, so each gets the frame its own evaluation would have given.
    fn source_at(&self, time: f64, cancelled: &(dyn Fn() -> bool + Sync), sources: Option<&SourceSamples>) -> Frame {
        let Some(sources) = sources else { return self.native_at_fraction_checked(time, cancelled) };
        let bits = time.to_bits();
        if let Some((_, frame)) = sources.0.borrow().iter().find(|(held, _)| *held == bits) {
            return frame.clone();
        }
        let frame = self.native_at_fraction_checked(time, cancelled);
        if !cancelled() {
            sources.0.borrow_mut().push((bits, frame.clone()));
        }
        frame
    }

    /// `baseSample`: the layer's pose from its keys, without movieclip replacements.
    fn sample_base_checked(&self, id: &str, track: &SheetTrack, tick: f64, cancelled: &(dyn Fn() -> bool + Sync), sources: Option<&SourceSamples>) -> Option<(Frame, Sampled)> {
        if tick >= track.end as f64 && !FIXED.contains(&id) {
            return None;
        }
        let keys: Vec<&SheetKey> = track.keys.iter().filter(|k| !k.patch_only).collect();
        let at = keys.partition_point(|k| k.tick as f64 <= tick);
        let key = *keys.get(at.checked_sub(1)?)?;
        let next = keys.get(at).copied();
        if matches!(key.value, SheetValue::Frame(None)) {
            return None;
        }
        if let Some(n) = next
            && matches!(n.value, SheetValue::Frame(None))
        {
            return match &key.value {
                SheetValue::SourceTick(t) => Some((self.source_at(*t, cancelled, sources), Sampled::Native(t.to_bits()))),
                SheetValue::Frame(Some(id)) => self.doc.pose_source(id).map(|k| {
                    (frame_of(&KeyRef { frame: k.clone(), duration: 1, easing: None, origin: Some(FrameRef::Source(id.clone())) }), Sampled::Source(id.clone()))
                }),
                SheetValue::Frame(None) => None,
            };
        }
        if let SheetValue::SourceTick(source) = key.value
            && next.is_none_or(|n| matches!(n.value, SheetValue::SourceTick(_)))
        {
            let (fraction, target) = match next {
                Some(n) => {
                    let SheetValue::SourceTick(ns) = n.value else { unreachable!() };
                    (((tick - key.tick as f64) / (n.tick as f64 - key.tick as f64)).clamp(0.0, 1.0), ns)
                }
                None => (0.0, source),
            };
            let time = source + fraction * (target - source);
            return Some((self.source_at(time, cancelled, sources), Sampled::Native(time.to_bits())));
        }
        if self.imported.get(id).copied().unwrap_or(false) {
            let index = at - 1;
            let (seq, first) = self.mixed_window(id, &keys, index);
            let fraction = next.map_or(0.0, |n| (tick - key.tick as f64) / (n.tick as f64 - key.tick as f64));
            return Some((evaluate_interval_checked(&self.doc, &seq, index - first, fraction, false, None, cancelled), Sampled::Track));
        }
        let seq = self.tracks.get(id)?;
        sample_pose_track_checked(&self.doc, seq, tick, None, cancelled).map(|frame| (frame, Sampled::Track))
    }

    /// A layer that mixes imported and authored keys (an imported animation after an
    /// edit) tweens through a window of the keys around the playhead: one before the
    /// interval and one after, each imported key standing in as the layer's own
    /// figures of the imported pose at its source tick (`baseSample`'s `imported`
    /// branch). Returns the window as a timeline and the index of its first key.
    pub(crate) fn mixed_window(&self, id: &str, keys: &[&SheetKey], index: usize) -> (Seq, usize) {
        let (first, last) = (index.saturating_sub(1), (index + 3).min(keys.len()));
        let fixed = FIXED.contains(&id);
        let window = keys[first..last]
            .iter()
            .enumerate()
            .map(|(i, entry)| {
                let (frame, origin) = match &entry.value {
                    SheetValue::SourceTick(time) => (Some(Arc::new(self.endpoint(id, fixed, *time))), None),
                    SheetValue::Frame(Some(fid)) => (self.doc.pose_source(fid).cloned(), Some(FrameRef::Source(fid.clone()))),
                    SheetValue::Frame(None) => (None, None),
                };
                let frame = frame.unwrap_or_else(|| {
                    // No pose: the first keyframe's own fields, without figures.
                    let mut blank = self.doc.keyframes.first().map(|k| (**k).clone()).unwrap_or_else(blank_keyframe);
                    blank.objects.clear();
                    blank.draw_order.clear();
                    blank.slot_of.clear();
                    Arc::new(blank)
                });
                let until = keys.get(first + i + 1).map_or(entry.tick + 1, |next| next.tick);
                KeyRef { frame, duration: until.saturating_sub(entry.tick), easing: Some(entry.easing.unwrap_or(Easing::LINEAR)), origin: if fixed { None } else { origin } }
            })
            .collect();
        (Seq { keys: window, version: 5, auto_easing: self.doc.auto_easing, ticks: Vec::new() }, first)
    }

    /// `snapshotPoseFrame(sourceAt(time), <the layer's figures>)`: the imported pose at
    /// `time` reduced to the figures of layer `id` and the figures they are joined to.
    fn endpoint(&self, id: &str, fixed: bool, time: f64) -> Keyframe {
        let source = self.native_at_fraction(time);
        let layers = self.doc.layers.clone().unwrap_or_default();
        let mut wanted = vec![false; source.objects.len()];
        if !fixed {
            let mut queue: Vec<usize> = (0..source.objects.len()).filter(|&slot| layers.layer_of(source.objects[slot].uid) == id).collect();
            for &slot in &queue {
                wanted[slot] = true;
            }
            let mut q = 0;
            while q < queue.len() {
                if let Some(parent) = source.objects[queue[q]].join.map(|j| j.slot as usize).filter(|&p| p < wanted.len() && !wanted[p]) {
                    wanted[parent] = true;
                    queue.push(parent);
                }
                q += 1;
            }
        }
        let mut remap = vec![u32::MAX; wanted.len()];
        let mut objects = Vec::new();
        for (slot, object) in source.objects.iter().enumerate().filter(|(slot, _)| wanted[*slot]) {
            remap[slot] = objects.len() as u32;
            objects.push(object.clone());
        }
        for object in objects.iter_mut() {
            if let Some(join) = object.join {
                let target = remap.get(join.slot as usize).copied().filter(|&slot| slot != u32::MAX);
                let rejoined = target.map(|slot| Join { slot, handle: join.handle });
                if rejoined != object.join {
                    Arc::make_mut(object).join = rejoined;
                }
            }
        }
        let mut frame = Keyframe {
            duration: 1,
            retained_vfx_tick: None,
            draw_order: source.draw_order.iter().filter_map(|&slot| remap.get(slot as usize).copied().filter(|&slot| slot != u32::MAX)).collect(),
            objects,
            camera: source.camera,
            background: source.background,
            background_b: source.background_b,
            background_mix: source.background_mix,
            easing: None,
            frame_id: None,
            slot_of: HashMap::new(),
            continuations: source.continuations.clone(),
            background_color: source.background_color,
            wind: source.wind,
            vfx: source.pose_vfx.clone(),
            has_vfx: false,
        };
        frame.reindex();
        frame
    }

    /// `sampleLayerSheet`: compose each layer's own pose track.
    fn sample_sheet_checked(&self, tick: f64, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
        let doc = &self.doc;
        let sources = SourceSamples::default();
        let scene = self.sample_track_checked("scene", tick, cancelled, Some(&sources));
        let camera = self.sample_track_checked("camera", tick, cancelled, Some(&sources));
        let layers = doc.layers.clone().unwrap_or_default();
        let mut frames = Vec::new();
        for id in &layers.order { if cancelled() { return None; } frames.push((id, self.sample_track_checked(id, tick, cancelled, Some(&sources)))); }
        drop(sources);
        // Imported layers that share one native pose are that pose, whole, slots included.
        if let (Some((scene, identity)), Some((_, other))) = (&scene, &camera)
            && *identity != Sampled::Track
            && other == identity
            && frames.iter().all(|(_, sampled)| match sampled {
                None => true,
                Some((frame, sampled)) => sampled == identity || (frame.objects.is_empty() && frame.continuations.is_empty()),
            })
        {
            let shared: std::collections::HashSet<&str> = frames.iter().filter(|(_, s)| s.as_ref().is_some_and(|(_, s)| s == identity)).map(|(id, _)| id.as_str()).collect();
            if scene.objects.iter().all(|o| shared.contains(layers.layer_of(o.uid))) && scene.continuations.iter().all(|(uid, _)| shared.contains(layers.layer_of(*uid))) {
                return Some(Frame { tick, ..scene.clone() });
            }
        }
        let mut objects: Vec<Arc<Object>> = Vec::new();
        let mut origins = Vec::new();
        let mut parents: Vec<Option<u32>> = Vec::new();
        let mut continuations = Vec::new();
        for (id, sampled) in &frames {
            if cancelled() { return None; }
            let Some((frame, _)) = sampled else { continue };
            continuations.extend(frame.continuations.iter().filter(|(uid, _)| layers.layer_of(*uid) == id.as_str()).cloned());
            for &slot in &frame.draw_order {
                if cancelled() { return None; }
                let object = &frame.objects[slot as usize];
                if layers.layer_of(object.uid) != id.as_str() {
                    continue;
                }
                parents.push(object.join.map(|j| frame.objects[j.slot as usize].uid));
                origins.push(frame.origins.get(slot as usize).cloned().flatten());
                objects.push(object.clone());
            }
        }
        let slots: HashMap<u32, u32> = objects.iter().enumerate().map(|(i, o)| (o.uid, i as u32)).collect();
        for (i, parent) in parents.iter().enumerate() {
            let object = &objects[i];
            if object.join.is_none() {
                continue;
            }
            let target = parent.and_then(|p| slots.get(&p).copied());
            let join = target.map(|slot| Join { slot, handle: object.join.unwrap().handle });
            if object.join != join {
                Arc::make_mut(&mut objects[i]).join = join;
            }
        }
        let scene = scene.map(|(frame, _)| frame);
        let (background, background_b, background_mix) = match &scene {
            Some(s) => (s.background, s.background_b, s.background_mix),
            None => (0, 0, 0.0),
        };
        let background_color = scene.as_ref().and_then(|s| s.background_color);
        let wind = scene.as_ref().and_then(|s| s.wind);
        let pose_vfx = scene.as_ref().and_then(|s| s.pose_vfx.clone());
        Some(Frame {
            tick,
            retained_vfx_tick: doc.keyframes.first().and_then(|k| k.retained_vfx_tick),
            draw_order: (0..objects.len() as u32).collect(),
            objects,
            camera: Some(camera.and_then(|(c, _)| c.camera).unwrap_or_default()),
            background,
            background_b,
            background_mix,
            origins,
            continuations,
            background_color,
            wind,
            pose_vfx,
            vfx: None,
            export_vfx: Vec::new(),
            parallax: None,
        })
    }
}

/// `nativeTimeline`: start and tick count of each keyframe.
pub fn native_timeline(doc: &Document) -> Vec<Row> {
    timeline_rows(doc.version, doc.keyframes.iter().map(|k| k.duration))
}

/// The native timeline from a document's version and keyframe durations (`duration_raw`).
pub fn timeline_rows(version: u32, durations: impl ExactSizeIterator<Item = u32>) -> Vec<Row> {
    let mut tick = 0;
    let n = durations.len();
    durations
        .enumerate()
        .map(|(i, duration)| {
            let ticks = frame_ticks(duration);
            let count = if version >= 5 && i == n - 1 { ticks.min(1) } else { ticks };
            let row = Row { start: tick, count };
            tick += count;
            row
        })
        .collect()
}

/// Row index and fraction for a tick (Editor.evaluatedFrame).
pub fn row_at(rows: &[Row], tick: f64) -> (usize, f64) {
    let index = rows.partition_point(|r| r.start as f64 <= tick).saturating_sub(1);
    let row = rows.get(index).copied().unwrap_or(Row { start: 0, count: 0 });
    let t = if row.count > 1 { ((tick - row.start as f64) / row.count as f64).clamp(0.0, 1.0) } else { 0.0 };
    (index, t)
}

/// Row and fraction without the editor's single-tick rule (movieclip sampling).
pub fn row_at_fraction(rows: &[Row], tick: f64) -> (usize, f64) {
    let index = rows.partition_point(|r| r.start as f64 <= tick).saturating_sub(1);
    let row = rows.get(index).copied().unwrap_or(Row { start: 0, count: 0 });
    let t = if row.count > 0 { (tick - row.start as f64) / row.count as f64 } else { 0.0 };
    (index, t)
}

/// `movieclipTime`: local clip time, or None when the clip is not shown.
pub fn movieclip_time(clip: &Movieclip, s: &MovieclipPlayback, tick: f64, fps: f64) -> Option<f64> {
    if tick < s.start || s.end.is_some_and(|e| tick >= e) {
        return None;
    }
    let duration = clip.duration;
    let at = s.restarts.partition_point(|r| r.0 <= tick);
    let (phase_tick, phase_offset) = match at.checked_sub(1) {
        Some(i) => s.restarts[i],
        None => (s.start, s.offset),
    };
    let raw = if s.mode == MovieclipMode::Single { phase_offset } else { phase_offset + (tick - phase_tick) * s.speed * clip.document.fps / fps };
    match s.mode {
        MovieclipMode::Loop => Some(((raw % duration) + duration) % duration),
        MovieclipMode::Once if raw >= duration => None,
        _ => Some(raw.clamp(0.0, (duration - 1.0).max(0.0))),
    }
}

/// Which of the editor's frame objects a layer's sample is (`sampleLayerSheet` caches
/// `sourceAt(time)` and returns retained sources as they are): layers whose samples are the
/// same object share it, slots included.
#[derive(Clone, Debug, PartialEq)]
enum Sampled {
    /// `sourceAt(time)`: the native timeline at a time (its bits).
    Native(u64),
    /// A retained pose source, by id.
    Source(Arc<str>),
    /// A frame of the layer's own (never shared with another layer's).
    Track,
}

/// The native timeline sampled for one evaluation of the layer sheet, by the bits of the time ([`Prepared::source_at`]). It lives
/// for that one call on the thread making it, and holds a frame for each time its tracks sample (one in a document whose layers
/// all stand for the imported animation).
#[derive(Default)]
struct SourceSamples(std::cell::RefCell<Vec<(u64, Frame)>>);

/// The pose track of a layer: its keys that carry a pose of their own.
fn pose_track(doc: &Document, id: &str, track: &SheetTrack) -> Seq {
    let keys = track.keys.iter().filter(|k| !k.patch_only).map(|k| (k, if let SheetValue::Frame(Some(fid)) = &k.value { Some(fid) } else { None }));
    virtual_track(doc, FIXED.contains(&id), keys.collect())
}

/// The pose track of what replaces movieclip `uid` on a layer: every key of the
/// layer, posing the frame it replaces the movieclip with (or nothing).
fn patch_track(doc: &Document, track: &SheetTrack, replaced: &[(u32, Arc<str>)]) -> Seq {
    let mut next = replaced.iter().peekable();
    let keys = track.keys.iter().enumerate().map(|(at, k)| (k, next.next_if(|(key, _)| *key as usize == at).map(|(_, frame_id)| frame_id)));
    virtual_track(doc, false, keys.collect())
}

/// The keys of `track` that replace each figure, in key order, with the first patch a key has for it.
fn patch_index(track: &SheetTrack) -> PatchIndex {
    let mut index = PatchIndex::new();
    for (at, key) in track.keys.iter().enumerate() {
        for patch in &key.movieclip_patches {
            let keys = index.entry(patch.uid).or_default();
            if keys.last().is_none_or(|(last, _)| *last as usize != at) {
                keys.push((at as u32, patch.frame_id.clone()));
            }
        }
    }
    index
}

/// A pose with nothing in it: no figures, the default camera, the first background.
pub(crate) fn blank_keyframe() -> Keyframe {
    Keyframe {
        duration: 1,
        retained_vfx_tick: None,
        objects: vec![],
        draw_order: vec![],
        camera: Some(Camera::default()),
        background: 0,
        background_b: 0,
        background_mix: 0.0,
        easing: None,
        frame_id: None,
        slot_of: HashMap::new(),
        continuations: Vec::new(),
        background_color: None,
        wind: None,
        vfx: None,
        has_vfx: false,
    }
}

/// `buildVirtualPoseTrack`: keys become a native timeline of their source poses.
fn virtual_track(doc: &Document, fixed: bool, mut keys: Vec<(&SheetKey, Option<&Arc<str>>)>) -> Seq {
    keys.sort_by(|a, b| a.0.tick.cmp(&b.0.tick).then((b.0.hidden as u8).cmp(&(a.0.hidden as u8))));
    let blank = Arc::new(blank_keyframe());
    let refs = keys
        .iter()
        .enumerate()
        .map(|(i, (key, frame_id))| {
            let (source, origin) = match frame_id.and_then(|fid| Some((doc.pose_source(fid)?, fid))) {
                Some((k, fid)) => (k.clone(), Some(FrameRef::Source((*fid).clone()))),
                None => (blank.clone(), None),
            };
            // Fixed tracks only need their camera/background fields.
            let source = if fixed && !source.objects.is_empty() {
                let mut k = (*source).clone();
                k.objects.clear();
                k.draw_order.clear();
                k.slot_of.clear();
                Arc::new(k)
            } else {
                source
            };
            let next = keys.get(i + 1);
            KeyRef {
                easing: if key.easing.is_some() { key.easing } else { source.easing },
                duration: if key.hidden { 0 } else { next.map(|n| n.0.tick.saturating_sub(key.tick)).unwrap_or(1) },
                frame: source,
                origin: if fixed { None } else { origin },
            }
        })
        .collect();
    Seq { keys: refs, version: 5, auto_easing: doc.auto_easing, ticks: keys.iter().map(|k| k.0.tick as f64).collect() }
}

/// `samplePoseTrack`: the interval around `tick`, tweening only the figures
/// `uids` (and their ancestors) when supplied.
pub(crate) fn sample_pose_track_checked(doc: &Document, seq: &Seq, tick: f64, uids: Option<&[u32]>, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Frame> {
    if cancelled() { return None; }
    let ticks = &seq.ticks;
    if ticks.is_empty() || tick < ticks[0] {
        return None;
    }
    let low = ticks.partition_point(|&t| t <= tick) - 1;
    let fraction = match ticks.get(low + 1) {
        Some(&next) if next > ticks[low] => ((tick - ticks[low]) / (next - ticks[low])).clamp(0.0, 1.0),
        _ => 0.0,
    };
    Some(evaluate_interval_checked(doc, seq, low, fraction, false, uids, cancelled))
}

/// `applyLayerOrder`: group back-to-front by user layer, stable within each.
pub fn apply_layer_order(doc: &Document, frame: &mut Frame) {
    let has_depth = frame.objects.iter().any(|o| o.z_index != 0.0);
    let Some(layers) = &doc.layers else {
        if has_depth {
            frame.draw_order.sort_by(|&a, &b| frame.objects[a as usize].z_index.total_cmp(&frame.objects[b as usize].z_index));
        }
        return;
    };
    if layers.order.len() < 2 && !has_depth {
        return;
    }
    let mut groups: Vec<Vec<u32>> = vec![Vec::new(); layers.order.len().max(1)];
    let index: HashMap<&str, usize> = layers.order.iter().enumerate().map(|(i, id)| (id.as_str(), i)).collect();
    for &slot in &frame.draw_order {
        let uid = frame.objects[slot as usize].uid;
        let g = index.get(layers.layer_of(uid)).copied().unwrap_or(0);
        groups[g].push(slot);
    }
    let mut next = Vec::with_capacity(frame.draw_order.len());
    for mut group in groups {
        if has_depth {
            group.sort_by(|&a, &b| frame.objects[a as usize].z_index.total_cmp(&frame.objects[b as usize].z_index));
        }
        next.extend(group);
    }
    frame.draw_order = next;
}

impl Frame {
    /// Makes this frame (converted of `record`, against `doc`) share the objects of `prior` (converted of `prior_record`, against
    /// `prior_doc`) where nothing changed: an object whose record holds the data the prior one did, of a figure that is the same
    /// definition in both documents, is the prior frame's own object. What was built of it, it still is
    /// ([`crate::geometry::BuildMemory`] keeps builds by the identity of the object).
    pub fn keep_unchanged(&mut self, record: &styk_doc::Value, prior: &Frame, prior_record: &styk_doc::Value, prior_doc: &Document, doc: &Document) {
        let (now, before) = (record.get("objects").and_then(styk_doc::Value::as_arr), prior_record.get("objects").and_then(styk_doc::Value::as_arr));
        let (Some(now), Some(before)) = (now, before) else { return };
        if now.len() != before.len() || now.len() != self.objects.len() || self.objects.len() != prior.objects.len() {
            return;
        }
        for (slot, object) in self.objects.iter_mut().enumerate() {
            let kept = &prior.objects[slot];
            let figure = object.figure;
            let same_figure = prior_doc.figure(figure).zip(doc.figure(figure)).is_some_and(|(was, is)| Arc::ptr_eq(was, is));
            if !Arc::ptr_eq(object, kept) && same_figure && now[slot].same_data(&before[slot]) {
                *object = kept.clone();
            }
        }
    }
}

#[cfg(test)]
mod patch_cache_tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use super::*;

    fn prepared() -> Arc<Prepared> {
        let text = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/eval/movieclip-joined.json")).unwrap();
        let tree = styk_doc::json::parse(&text).unwrap();
        Arc::new(crate::prepare(crate::from_value(&tree, "").unwrap()))
    }

    /// The page's thread may not wait (D7): a track is asked for while another thread holds every cache the answer would be kept in, and
    /// is made all the same, with no one waited for.
    #[test]
    fn a_track_is_made_while_the_caches_are_held_by_another_thread() {
        let prepared = prepared();
        let (layer, uid) = prepared.patches.keys().next().cloned().expect("the document replaces figures with a movieclip's frames");
        let asked = {
            let (held_by_us, wait) = mpsc::channel::<()>();
            let (done, answer) = mpsc::channel();
            // Held here, on this thread, until the answer is in.
            let seqs = prepared.patch_seqs.lock().unwrap();
            let cell = prepared.patches.get(&(layer.clone(), uid)).unwrap().lock().unwrap();
            let index = prepared.patch_index.get(&layer).unwrap().lock().unwrap();
            let asking = prepared.clone();
            let asker = std::thread::spawn(move || {
                held_by_us.send(()).ok();
                done.send(asking.patch_track(&layer, uid).is_some()).ok();
            });
            wait.recv().unwrap();
            let asked = answer.recv_timeout(Duration::from_secs(10));
            drop((seqs, cell, index));
            asker.join().unwrap();
            asked
        };
        assert_eq!(asked, Ok(true), "the track was made with the caches busy, not waited for");
    }

    /// Cold samples from several threads at once give the frames one thread gives, and every track they made is shared as it should be.
    #[test]
    fn cold_samples_from_several_threads_give_the_frames_one_thread_gives() {
        let shape = |frame: &Frame| -> Vec<(u32, u32, u64, u64)> { frame.objects.iter().map(|object| (object.uid, object.figure, object.root[0].to_bits(), object.root[1].to_bits())).collect() };
        let reference = prepared();
        let ticks: Vec<f64> = (0..24).map(f64::from).collect();
        let expected: Vec<Vec<(u32, u32, u64, u64)>> = ticks.iter().map(|tick| shape(&reference.evaluate(*tick))).collect();
        for _round in 0..8 {
            let cold = prepared();
            let results: Vec<Vec<Vec<(u32, u32, u64, u64)>>> = std::thread::scope(|scope| {
                let threads: Vec<_> = (0..6).map(|offset| {
                    let (cold, ticks) = (&cold, &ticks);
                    scope.spawn(move || (0..ticks.len()).map(|i| shape(&cold.evaluate(ticks[(i + offset * 4) % ticks.len()]))).collect::<Vec<_>>())
                }).collect();
                threads.into_iter().map(|thread| thread.join().unwrap()).collect()
            });
            for (offset, got) in results.iter().enumerate() {
                for (i, frame) in got.iter().enumerate() {
                    assert_eq!(frame, &expected[(i + offset * 4) % ticks.len()], "thread {offset}, sample {i}");
                }
            }
            let (replaced, made, distinct) = cold.patch_tracks();
            assert!(made <= replaced && distinct <= made, "{replaced} replaced, {made} asked, {distinct} different");
        }
    }
}

/// Remembers a pose's angles before its sway is added (a shared copy, so nothing is copied), which a figure whose
/// swaying bones stay out of the body reads ([`crate::hair`]): the mesh keeps them from going deeper than as keyed.
fn keep_unswayed(object: &mut Object) {
    if object.unswayed.is_none() {
        object.unswayed = Some(object.angles.clone());
    }
}
