//! Cloth (StykNowdz, docs/BLENDER-LITE.md "Cloth"): a 3D Nowdz part marked as cloth (a cape, a hood, a sleeve) hangs
//! and flows on the stage. Where the cloth touches the body it is pinned and follows its skin; the rest is a net of
//! points joined along the part's edges, pulled down by gravity, drawn back toward where its skin puts it (so a sleeve
//! keeps round its arm and a cape keeps its cut), kept to its edges' lengths, pushed out of the bones it is worn on,
//! held back by the air as the figure moves and carried by how it speeds up and slows down. Nothing of it is stored: a frame is worked out again from the ticks just
//! before it, starting from the cloth as it was modelled, so it is the same however it is reached; the tick shown takes
//! its pins as posed, so the cloth follows a drag at once.
use std::sync::Arc;

/// The ticks before the one shown that the cloth is run over.
pub const WINDOW: usize = 48;

/// How a cloth hangs and moves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Light and floaty: it falls slowly and flutters.
    Silk,
    Cotton,
    /// Heavy: it falls hard and swings little.
    Heavy,
}

impl Kind {
    /// (gravity, air, stiffness passes, hold, stream): how much of gravity pulls it, how much of its speed the air takes
    /// each tick, how many times a tick its edges are kept to length, how much of the way back to its skin it goes each
    /// tick, and how much of the figure's move the air holds it back by.
    fn feel(self) -> (f64, f64, usize, f64, f64) {
        match self {
            Kind::Silk => (0.55, 0.09, 6, 0.1, 0.5),
            Kind::Cotton => (0.8, 0.05, 8, 0.16, 0.35),
            Kind::Heavy => (1.0, 0.03, 10, 0.24, 0.2),
        }
    }
}

/// A figure's cloth, as its mesh stores it (`spatialMesh.cloth`).
#[derive(Clone, Debug, PartialEq)]
pub struct ClothPlan {
    pub kind: Kind,
    /// The cloth's mesh vertices, and which of them are pinned to the body.
    pub vertices: Vec<u32>,
    pub pinned: Vec<bool>,
    /// Per mesh vertex: its place in `vertices` (`u32::MAX`: not cloth).
    pub slot: Vec<u32>,
    /// The net: pairs of cloth points and their length as modelled.
    pub edges: Vec<(u32, u32, f64)>,
    /// Mesh vertices that keep their place beside a cloth point (an outline's): (vertex, cloth point).
    pub follow: Vec<(u32, u32)>,
    /// The bones the cloth stays out of: the mesh's bone ordinal and the body's thickness about it.
    pub colliders: Vec<(u32, f64)>,
}

impl ClothPlan {
    /// `{kind, vertices, pinned, follow, colliders}` against a mesh of `vertices` points whose `bones` are segment indices
    /// (`index_of`: a segment id's index), with the mesh's bind positions and triangles for the net.
    pub fn compile(cloth: &styk_doc::Value, positions: &[f64], indices: &[u32], bones: &[u32], index_of: &dyn Fn(u32) -> Option<u32>) -> Option<ClothPlan> {
        use styk_doc::Value;
        let count = positions.len() / 3;
        let whole = |v: f64| (v.is_finite() && v >= 0.0 && v.fract() == 0.0).then_some(v as usize);
        let kind = match cloth.get("kind").and_then(Value::as_f64)? as i64 {
            0 => Kind::Silk,
            1 => Kind::Cotton,
            2 => Kind::Heavy,
            _ => return None,
        };
        let vertices: Vec<u32> = cloth.get("vertices").and_then(Value::numbers)?.into_iter().map(|v| whole(v).filter(|&v| v < count).map(|v| v as u32)).collect::<Option<_>>()?;
        let pinned: Vec<bool> = cloth.get("pinned").and_then(Value::numbers)?.into_iter().map(|v| v != 0.0).collect();
        if vertices.is_empty() || pinned.len() != vertices.len() {
            return None;
        }
        let mut slot = vec![u32::MAX; count];
        for (i, &v) in vertices.iter().enumerate() {
            slot[v as usize] = i as u32;
        }
        let at = |v: u32| [positions[v as usize * 3], positions[v as usize * 3 + 1], positions[v as usize * 3 + 2]];
        let mut edges: Vec<(u32, u32, f64)> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for t in indices.chunks_exact(3) {
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let (Some(&sa), Some(&sb)) = (slot.get(a as usize), slot.get(b as usize)) else { continue };
                if sa == u32::MAX || sb == u32::MAX || sa == sb || !seen.insert((sa.min(sb), sa.max(sb))) {
                    continue;
                }
                let (p, q) = (at(a), at(b));
                edges.push((sa, sb, ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()));
            }
        }
        let numbers = |key: &str| cloth.get(key).and_then(Value::numbers).unwrap_or_default();
        let follow = numbers("follow").chunks_exact(2).filter_map(|p| Some((whole(p[0]).filter(|&v| v < count)? as u32, whole(p[1]).filter(|&s| s < vertices.len())? as u32))).collect();
        let colliders = numbers("colliders")
            .chunks_exact(2)
            .filter_map(|c| {
                let index = index_of(whole(c[0])? as u32)?;
                let ordinal = bones.iter().position(|&b| b == index)? as u32;
                (c[1].is_finite() && c[1] > 0.0).then_some((ordinal, c[1]))
            })
            .collect();
        Some(ClothPlan { kind, vertices, pinned, slot, edges, follow, colliders })
    }
}

/// The cloth as its bones hold it on one tick: each point where its skin puts it (figure space), the body's bones as
/// capsules, and where the figure stood.
#[derive(Clone, Debug, PartialEq)]
pub struct ClothTick {
    pub points: Arc<[[f64; 3]]>,
    pub capsules: Arc<[([f64; 3], [f64; 3], f64)]>,
    pub root: [f64; 2],
    pub scale: f64,
}

/// The ticks before the one shown (oldest first), and gravity in figure units a tick squared.
#[derive(Clone, Debug, PartialEq)]
pub struct ClothHistory {
    pub ticks: Vec<Arc<ClothTick>>,
    pub gravity: f64,
    /// The air the figure stood in on each of those ticks and on the one shown ([`crate::wind`]; none for still air).
    pub air: Arc<[[f64; 2]]>,
    /// How far past the last of `ticks` the moment shown is: a whole tick, or a part of one (slow motion).
    pub part: f64,
}

/// Gravity at `fps` frames a second: 9.8 m/s² at 100 figure units a metre.
pub fn gravity(fps: f64) -> f64 {
    let fps = if fps.is_finite() && fps > 0.0 { fps } else { 24.0 };
    980.0 / (fps * fps)
}

/// Where each cloth point is on the tick shown (`now`), run from the oldest tick of `history` on; `mirror` flips how
/// the figure's moves read in its own space. Between two ticks (slow motion) it is that part of the way from one to the next.
pub fn simulate(plan: &ClothPlan, history: &ClothHistory, now: &ClothTick, mirror: bool) -> Vec<[f64; 3]> {
    let before = history.ticks.last().filter(|before| history.part > 0.0 && history.part < 1.0 && before.points.len() == now.points.len() && before.capsules.len() == now.capsules.len());
    let Some(before) = before else { return steps(plan, history, now, mirror).0 };
    // The figure as it will be on the next tick, if it goes on as it has since the one before.
    let on = |a: f64, b: f64| a + (b - a) / history.part;
    let on3 = |a: [f64; 3], b: [f64; 3]| [on(a[0], b[0]), on(a[1], b[1]), on(a[2], b[2])];
    let next = ClothTick {
        root: [on(before.root[0], now.root[0]), on(before.root[1], now.root[1])],
        scale: on(before.scale, now.scale),
        points: before.points.iter().zip(now.points.iter()).map(|(a, b)| on3(*a, *b)).collect(),
        capsules: before.capsules.iter().zip(now.capsules.iter()).map(|(a, b)| (on3(a.0, b.0), on3(a.1, b.1), on(a.2, b.2).max(0.0))).collect(),
    };
    let (next, last) = steps(plan, history, &next, mirror);
    next.iter().zip(&last).enumerate().map(|(i, (b, a))| if plan.pinned.get(i) == Some(&true) { now.points[i] } else { [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * history.part) }).collect()
}

/// The cloth's points after the last step, and before it.
fn steps(plan: &ClothPlan, history: &ClothHistory, now: &ClothTick, mirror: bool) -> (Vec<[f64; 3]>, Vec<[f64; 3]>) {
    let (ticks, airs): (Vec<&ClothTick>, Vec<[f64; 2]>) = history
        .ticks
        .iter()
        .map(|t| &**t)
        .chain(std::iter::once(now))
        .enumerate()
        .map(|(j, t)| (t, history.air.get(j).copied().unwrap_or([0.0, 0.0])))
        .filter(|(t, _)| t.points.len() == plan.vertices.len())
        .unzip();
    let Some(first) = ticks.first() else { return (now.points.to_vec(), now.points.to_vec()) };
    let (pull, air, passes, hold, stream) = plan.kind.feel();
    let g = history.gravity * pull;
    let mut x: Vec<[f64; 3]> = first.points.to_vec();
    let mut before = x.clone();
    let mut last = x.clone();
    let flip = if mirror { -1.0 } else { 1.0 };
    for j in 1..ticks.len() {
        let tick = ticks[j];
        last.clone_from(&x);
        let scale = if tick.scale.is_finite() && tick.scale.abs() > 1e-9 { tick.scale.abs() } else { 1.0 };
        // The figure's own space moves with its root: a speeding up or slowing down pushes the cloth the other way.
        let carried = if j >= 2 {
            let (a, b, c) = (ticks[j].root, ticks[j - 1].root, ticks[j - 2].root);
            [-(a[0] - 2.0 * b[0] + c[0]) / scale * flip, -(a[1] - 2.0 * b[1] + c[1]) / scale]
        } else {
            [-(ticks[j].root[0] - ticks[j - 1].root[0]) / scale * flip, -(ticks[j].root[1] - ticks[j - 1].root[1]) / scale]
        };
        // The air the figure moves through holds the cloth back by part of the move.
        let blowing = airs[j];
        let moved = [(ticks[j].root[0] - ticks[j - 1].root[0] - blowing[0]) / scale * flip, (ticks[j].root[1] - ticks[j - 1].root[1] - blowing[1]) / scale];
        for i in 0..x.len() {
            if plan.pinned[i] {
                before[i] = x[i];
                x[i] = tick.points[i];
                continue;
            }
            let p = x[i];
            let v = [(p[0] - before[i][0]) * (1.0 - air), (p[1] - before[i][1]) * (1.0 - air), (p[2] - before[i][2]) * (1.0 - air)];
            before[i] = p;
            let skin = tick.points[i];
            x[i] = [
                p[0] + v[0] + carried[0] - moved[0] * stream + (skin[0] - p[0]) * hold,
                p[1] + v[1] + g + carried[1] - moved[1] * stream + (skin[1] - p[1]) * hold,
                p[2] + v[2] + (skin[2] - p[2]) * hold,
            ];
        }
        for _ in 0..passes {
            for &(a, b, length) in &plan.edges {
                let (a, b) = (a as usize, b as usize);
                let d = [x[b][0] - x[a][0], x[b][1] - x[a][1], x[b][2] - x[a][2]];
                let distance = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
                if distance < 1e-9 {
                    continue;
                }
                let off = (distance - length) / distance;
                let (wa, wb) = match (plan.pinned[a], plan.pinned[b]) {
                    (true, true) => continue,
                    (true, false) => (0.0, 1.0),
                    (false, true) => (1.0, 0.0),
                    (false, false) => (0.5, 0.5),
                };
                for k in 0..3 {
                    x[a][k] += d[k] * off * wa;
                    x[b][k] -= d[k] * off * wb;
                }
            }
            for (i, p) in x.iter_mut().enumerate() {
                if !plan.pinned[i] {
                    *p = outside(*p, tick.points[i], &tick.capsules);
                }
            }
        }
    }
    (x, last)
}

/// `p` pushed out of every capsule it is inside, but never further out than `skin` (where its skin puts it) lies from
/// that bone: a cloth made to sit close to or inside the body rests as it was made, and only falls no deeper.
fn outside(mut p: [f64; 3], skin: [f64; 3], capsules: &[([f64; 3], [f64; 3], f64)]) -> [f64; 3] {
    for &(a, b, r) in capsules {
        let ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let length = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
        let from_axis = |q: [f64; 3]| {
            let t = if length > 1e-12 { (((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1] + (q[2] - a[2]) * ab[2]) / length).clamp(0.0, 1.0) } else { 0.0 };
            let c = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
            (c, [q[0] - c[0], q[1] - c[1], q[2] - c[2]])
        };
        let (c, d) = from_axis(p);
        let distance = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
        let (_, rest) = from_axis(skin);
        let r = r.min((rest[0] * rest[0] + rest[1] * rest[1] + rest[2] * rest[2]).sqrt());
        if distance < r && distance > 1e-9 {
            let k = r / distance;
            p = [c[0] + d[0] * k, c[1] + d[1] * k, c[2] + d[2] * k];
        }
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A strip of cloth three points long hanging from its top point, modelled sticking straight out sideways.
    fn strip(kind: Kind) -> ClothPlan {
        ClothPlan { kind, vertices: vec![0, 1, 2], pinned: vec![true, false, false], slot: vec![0, 1, 2], edges: vec![(0, 1, 10.0), (1, 2, 10.0)], follow: Vec::new(), colliders: Vec::new() }
    }
    fn tick(root: [f64; 2], capsules: Vec<([f64; 3], [f64; 3], f64)>) -> Arc<ClothTick> {
        Arc::new(ClothTick { points: vec![[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [20.0, 0.0, 0.0]].into(), capsules: capsules.into(), root, scale: 1.0 })
    }

    #[test]
    fn cloth_falls_to_hang_below_its_pin_and_keeps_its_length() {
        let history = ClothHistory { ticks: (0..WINDOW).map(|_| tick([0.0, 0.0], Vec::new())).collect(), gravity: gravity(24.0), air: Arc::from([]), part: 1.0 };
        let x = simulate(&strip(Kind::Cotton), &history, &tick([0.0, 0.0], Vec::new()), false);
        assert_eq!(x[0], [0.0, 0.0, 0.0], "the pin holds");
        assert!(x[2][1] > 6.0 && x[2][0] < 19.0, "it sags under its weight, held toward its cut: {x:?}");
        let length = |a: [f64; 3], b: [f64; 3]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt();
        assert!((length(x[0], x[1]) - 10.0).abs() < 1.0 && (length(x[1], x[2]) - 10.0).abs() < 1.0, "{x:?}");
        let once = simulate(&strip(Kind::Cotton), &history, &tick([0.0, 0.0], Vec::new()), false);
        assert_eq!(x, once, "the same every time");
        assert_eq!(simulate(&strip(Kind::Cotton), &ClothHistory { ticks: Vec::new(), gravity: 1.0, air: Arc::from([]), part: 1.0 }, &tick([0.0, 0.0], Vec::new()), false), tick([0.0, 0.0], Vec::new()).points.to_vec(), "nothing before: as modelled");
    }

    #[test]
    fn running_makes_it_trail_and_the_body_keeps_it_out() {
        let still = ClothHistory { ticks: (0..WINDOW).map(|_| tick([0.0, 0.0], Vec::new())).collect(), gravity: gravity(24.0), air: Arc::from([]), part: 1.0 };
        // Hanging, then running right faster and faster for the last ten ticks.
        let running = ClothHistory { ticks: (0..WINDOW).map(|t: usize| { let s = t.saturating_sub(WINDOW - 10) as f64; tick([s * s, 0.0], Vec::new()) }).collect(), gravity: gravity(24.0), air: Arc::from([]), part: 1.0 };
        let hanging = simulate(&strip(Kind::Silk), &still, &tick([0.0, 0.0], Vec::new()), false);
        let trailing = simulate(&strip(Kind::Silk), &running, &tick([121.0, 0.0], Vec::new()), false);
        assert!(trailing[2][0] < hanging[2][0] - 2.0, "the tip trails behind the run: {trailing:?} {hanging:?}");
        // A wind to the left blows the cloth the way running right does.
        let windy = ClothHistory { ticks: (0..WINDOW).map(|_| tick([0.0, 0.0], Vec::new())).collect(), gravity: gravity(24.0), air: vec![[-8.0, 0.0]; WINDOW + 1].into(), part: 1.0 };
        let blown = simulate(&strip(Kind::Silk), &windy, &tick([0.0, 0.0], Vec::new()), false);
        assert!(blown[2][0] < hanging[2][0] - 2.0, "downwind: {blown:?}");
        // A bone straight below the pin: the cloth drapes round it rather than through it.
        let body = vec![([0.0, 5.0, 0.0], [0.0, 40.0, 0.0], 6.0)];
        let draped = ClothHistory { ticks: (0..WINDOW).map(|_| tick([0.0, 0.0], body.clone())).collect(), gravity: gravity(24.0), air: Arc::from([]), part: 1.0 };
        let x = simulate(&strip(Kind::Heavy), &draped, &tick([0.0, 0.0], body.clone()), false);
        for p in &x[1..] {
            let d = (p[0] * p[0] + p[2] * p[2]).sqrt();
            assert!(p[1] < 5.0 || d >= 6.0 - 1e-6, "outside the bone: {p:?}");
        }
    }

    #[test]
    fn a_cloth_made_close_to_the_body_is_not_pushed_off_it() {
        // A thick bone along the strip, just below it: the strip was made sitting a unit from its middle, inside it.
        let body = vec![([0.0, 1.0, 0.0], [20.0, 1.0, 0.0], 6.0)];
        let history = ClothHistory { ticks: (0..WINDOW).map(|_| tick([0.0, 0.0], body.clone())).collect(), gravity: gravity(24.0), air: Arc::from([]), part: 1.0 };
        let x = simulate(&strip(Kind::Heavy), &history, &tick([0.0, 0.0], body.clone()), false);
        for p in &x[1..] {
            let d = ((p[1] - 1.0).powi(2) + p[2] * p[2]).sqrt();
            assert!(d >= 1.0 - 1e-6, "it sinks no deeper than it was made: {p:?}");
            assert!(d < 6.0 - 1e-3, "and is not shoved out to the bone's edge: {p:?}");
        }
    }

    #[test]
    fn between_two_ticks_it_is_on_its_way_from_one_to_the_next() {
        let at = |t: f64| tick([t * t, 0.0], Vec::new());
        let plan = strip(Kind::Cotton);
        let shown = |t: f64| {
            let (past, part) = (t.ceil() as usize, t - t.ceil() + 1.0);
            simulate(&plan, &ClothHistory { ticks: (0..past).map(|t| at(t as f64)).collect(), gravity: gravity(24.0), air: Arc::from([]), part }, &at(t), false)
        };
        let (from, to) = (shown(20.0)[2], shown(21.0)[2]);
        let whole = (to[1] - from[1]).hypot(to[0] - from[0]);
        let mut last = from;
        for i in 1..=10 {
            let p = shown(20.0 + i as f64 / 10.0)[2];
            let step = (p[1] - last[1]).hypot(p[0] - last[0]);
            assert!(step < whole * 0.25 + 1e-9, "step {i}: {step} of {whole}");
            last = p;
        }
        assert!((last[0] - to[0]).hypot(last[1] - to[1]) < 1e-9);
    }
}
