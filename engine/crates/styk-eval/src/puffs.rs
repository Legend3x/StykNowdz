//! Puffs (StykNowdz, docs/BLENDER-LITE.md "Puffs"): little clouds that break off a 3D Nowdz part marked to shed them
//! (cloud hair) when the character moves fast or lands, then drift up and away, swell and fade. They are drawn as part
//! of the figure's mesh: each part gets a few round blobs of its own colour (`spatialMesh.puffs`), and each blob is one
//! puff at a time, born on a fixed beat of its own. Whether a blob's latest beat let a puff go is read from how the
//! figure moved around it, so a frame is the same however it is reached, and a puff once born stays where it was let go
//! while the character moves on.
use std::sync::Arc;

use styk_math::{cos, sin};

/// How long a puff lives, in ticks.
pub const LIFE: usize = 36;
/// The ticks before the one shown that a puff's birth is read from (its life and the two ticks its speed needs).
pub const WINDOW: usize = LIFE + 2;

/// One part's puffs, as the mesh stores them.
#[derive(Clone, Debug, PartialEq)]
pub struct PuffPlan {
    /// The part's own vertices, whose middle the puffs leave from.
    pub from: usize,
    pub count: usize,
    /// The blobs: `blobs` runs of `per` vertices from `start`.
    pub start: usize,
    pub blobs: usize,
    pub per: usize,
    /// The part's size (figure units).
    pub size: f64,
    /// Many puffs rather than a few: let go more easily.
    pub many: bool,
}

impl PuffPlan {
    /// `spatialMesh.puffs`: seven numbers a part (from, count, start, blobs, per, size, many), checked against the
    /// mesh's `vertices`.
    pub fn compile(numbers: &[f64], vertices: usize) -> Vec<PuffPlan> {
        numbers
            .chunks_exact(7)
            .filter_map(|n| {
                let whole = |v: f64| (v.is_finite() && v >= 0.0 && v.fract() == 0.0).then_some(v as usize);
                let plan = PuffPlan { from: whole(n[0])?, count: whole(n[1])?, start: whole(n[2])?, blobs: whole(n[3])?, per: whole(n[4])?, size: n[5], many: n[6] != 0.0 };
                (plan.count > 0 && plan.from + plan.count <= vertices && plan.per >= 4 && plan.start + plan.blobs * plan.per <= vertices && plan.size.is_finite() && plan.size > 0.0).then_some(plan)
            })
            .collect()
    }
}

/// Where the figure stood on the ticks up to the moment shown (the last), for its puffs.
#[derive(Clone, Debug, PartialEq)]
pub struct Puffs {
    pub tick: f64,
    pub roots: Arc<[[f64; 2]]>,
    /// The air the figure stood in on each of those ticks, which carries the puffs let go then ([`crate::wind`];
    /// none for still air).
    pub air: Arc<[[f64; 2]]>,
}

/// A number in [0, 1) from a blob and the tick it let a puff go.
fn hash(k: usize, birth: i64, salt: u32) -> f64 {
    let mut h = (k as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ (birth as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f) ^ u64::from(salt).wrapping_mul(0x1656_67b1_9e37_79f9);
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
    h ^= h >> 33;
    (h >> 11) as f64 / (1u64 << 53) as f64
}

/// Blob `k` of `plan` at the tick shown: where its puff is from the part's middle (screen pixels) and how big it is (a
/// part of its full size), or `None` when the blob holds no puff now.
pub fn blob(plan: &PuffPlan, k: usize, puffs: &Puffs, scale: f64) -> Option<([f64; 2], f64)> {
    let now = puffs.tick.floor();
    // Between two ticks (slow motion) the last root is where the figure is on its way from one to the next.
    let part = puffs.tick - now;
    let last = *puffs.roots.last()?;
    let n = puffs.roots.len() - (part > 0.0) as usize;
    if n < 3 || !now.is_finite() || now < 0.0 || plan.blobs == 0 {
        return None;
    }
    let beat = (k * LIFE / plan.blobs) as i64;
    let age = (now as i64 - beat).rem_euclid(LIFE as i64) as usize;
    let at = (n - 1).checked_sub(age)?;
    if at < 2 {
        return None;
    }
    let birth = now as i64 - age as i64;
    let r = &puffs.roots;
    let scale = if scale.is_finite() && scale.abs() > 1e-9 { scale.abs() } else { 1.0 };
    let v = [r[at][0] - r[at - 1][0], r[at][1] - r[at - 1][1]];
    let before = [r[at - 1][0] - r[at - 2][0], r[at - 1][1] - r[at - 2][1]];
    let speed = v[0].hypot(v[1]) / scale;
    let landing = (v[0] - before[0]).hypot(v[1] - before[1]) / scale;
    let (fast, hard, often) = if plan.many { (4.0, 8.0, 0.95) } else { (7.0, 12.0, 0.7) };
    if !(speed >= fast || landing >= hard) || hash(k, birth, 1) >= often {
        return None;
    }
    // Let go somewhere about the part where the figure stood then, then drifting up and behind its move.
    let spread = plan.size * scale * 0.35;
    let turn = std::f64::consts::TAU * hash(k, birth, 2);
    let reach = spread * hash(k, birth, 3).sqrt();
    let start = [r[at][0] - last[0] + reach * cos(turn), r[at][1] - last[1] + reach * sin(turn)];
    let air = puffs.air.get(at).copied().unwrap_or([0.0, 0.0]);
    let drift = [-v[0] * 0.25 + air[0] * 0.6 + (hash(k, birth, 4) - 0.5) * 1.2 * scale, -v[1] * 0.25 + air[1] * 0.6 - 0.9 * scale];
    let age = age as f64 + part;
    let place = [start[0] + drift[0] * age, start[1] + drift[1] * age];
    // It swells quickly, then shrinks away.
    let u = age / LIFE as f64;
    let s = if u < 0.2 { u / 0.2 } else { 1.0 - (u - 0.2) / 0.8 };
    let s = s * s * (3.0 - 2.0 * s);
    Some((place, s * (0.7 + 0.6 * hash(k, birth, 5))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(many: bool) -> PuffPlan {
        PuffPlan { from: 0, count: 4, start: 4, blobs: 8, per: 6, size: 100.0, many }
    }
    fn walk(speed: f64, ticks: usize) -> Puffs {
        Puffs { tick: (ticks - 1) as f64, roots: (0..ticks).map(|t| [speed * t as f64, 0.0]).collect::<Vec<_>>().into(), air: Arc::from([]) }
    }

    #[test]
    fn standing_still_sheds_nothing_and_running_sheds_puffs() {
        let p = plan(true);
        assert!((0..p.blobs).all(|k| blob(&p, k, &walk(0.0, 60), 1.0).is_none()));
        let running = walk(10.0, 60);
        let shed: Vec<_> = (0..p.blobs).filter_map(|k| blob(&p, k, &running, 1.0)).collect();
        assert!(shed.len() >= 3, "{shed:?}");
        // They stay where they were let go: behind the runner, more so the older they are.
        assert!(shed.iter().all(|(at, size)| at[0] <= p.size * 0.35 && *size >= 0.0 && *size <= 1.3));
        assert!(shed.iter().any(|(at, _)| at[0] < -50.0));
    }

    #[test]
    fn a_landing_sheds_puffs_and_a_few_need_more_than_many() {
        // Falling, then stopped hard at tick 40.
        let roots: Vec<[f64; 2]> = (0..60).map(|t: usize| [0.0, 15.0 * t.min(40) as f64]).collect();
        let mut seen = false;
        for now in 41..60 {
            let landed = Puffs { tick: now as f64, roots: roots[..=now].to_vec().into(), air: Arc::from([]) };
            seen |= (0..8).any(|k| blob(&plan(false), k, &landed, 1.0).is_some());
        }
        assert!(seen, "the landing lets puffs go even with a few");
        let jog = walk(5.0, 60);
        assert!((0..8).all(|k| blob(&plan(false), k, &jog, 1.0).is_none()), "a few need a faster move");
        assert!((0..8).any(|k| blob(&plan(true), k, &jog, 1.0).is_some()));
    }

    #[test]
    fn the_same_tick_shows_the_same_puffs_and_bad_plans_are_dropped() {
        let p = plan(true);
        assert_eq!((0..8).map(|k| blob(&p, k, &walk(10.0, 50), 1.0)).collect::<Vec<_>>(), (0..8).map(|k| blob(&p, k, &walk(10.0, 50), 1.0)).collect::<Vec<_>>());
        assert_eq!(PuffPlan::compile(&[0.0, 4.0, 4.0, 2.0, 6.0, 50.0, 1.0], 16).len(), 1);
        assert!(PuffPlan::compile(&[0.0, 4.0, 4.0, 2.0, 6.0, 50.0, 1.0], 15).is_empty(), "blobs past the mesh");
        assert!(PuffPlan::compile(&[0.0, 4.0, 4.0, 2.0, 6.0, -1.0, 1.0], 16).is_empty());
    }

    #[test]
    fn a_puff_drifts_on_between_two_ticks() {
        let p = plan(true);
        let at = |t: f64| Puffs { tick: t, roots: (0..=t.ceil() as usize).map(|i| [10.0 * (i as f64).min(t), 0.0]).collect::<Vec<_>>().into(), air: Arc::from([]) };
        let mut seen = 0;
        for k in 0..p.blobs {
            let (Some(a), Some(b), Some(c)) = (blob(&p, k, &at(40.0), 1.0), blob(&p, k, &at(40.5), 1.0), blob(&p, k, &at(41.0), 1.0)) else { continue };
            seen += 1;
            assert!((b.0[0] - (a.0[0] + c.0[0]) / 2.0).abs() < 1e-9 && (b.0[1] - (a.0[1] + c.0[1]) / 2.0).abs() < 1e-9);
            assert!((b.1 - (a.1 + c.1) / 2.0).abs() < 0.05);
        }
        assert!(seen >= 3);
    }
}
