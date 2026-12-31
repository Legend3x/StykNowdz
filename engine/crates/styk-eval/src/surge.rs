//! Hair and capes in an aura or lightning (StykNowdz; docs/engine/vfx.md, "Hair and capes"): with an effect's Move hair and
//! cape on, the hair of a 3D Nowdz model lifts, whips out and stands up in spikes, and its cape blows out behind it, as the
//! effect does: with the aura's mood, through its start-up, and back down after its end.
//!
//! Two things make it. A [`Plan`] is worked out once per model from its mesh alone: the strands of its hair (where each
//! grows from, where its tip is, which points go with it), found from what sticks out of the hair, and how far down its
//! cape each point hangs. A [`Now`] is what the effect does at one tick. [`Plan::offsets`] moves the points as modelled, before
//! their bones do, so the hair goes with the head however it turns. Nothing is stored, and a tick is the same however it is
//! reached. Figure space: y down, the model facing +z.
use std::collections::HashMap;
use std::sync::Arc;

use styk_math::{atan2, cos, exp, hypot, norm, sin};

use crate::spatial::MeshPlan;
use crate::vfx::generated::flame::Startup;
use crate::vfx::generated::layers::clamp;
use crate::vfx::generated::particle::smoothstep;
use crate::vfx::registry::{AuraMood, LightningStyle};

/// The part an effect names as the hair or the cape: found by its name, none, or the part whose name has this [`part_key`].
pub const AUTO: u32 = 0;
pub const NONE: u32 = 1;

/// The mesh's triangles that are one part of the model, by its name (`spatialMesh.groups`).
#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    pub name: Box<str>,
    /// Its first triangle, and how many it has.
    pub start: u32,
    pub count: u32,
    /// Its ink outline: a shell around it, a little outside each of its points.
    pub outline: bool,
}

/// The model's parts of a mesh's `groups`. A part's outline and inside are part of it.
pub fn parts(mesh: &styk_doc::Value) -> Vec<Part> {
    use styk_doc::Value;
    let whole = |g: &Value, key: &str| g.get(key).and_then(Value::as_f64).filter(|n| n.fract() == 0.0 && (0.0..=u32::MAX as f64).contains(n)).map(|n| n as u32);
    mesh.get("groups").and_then(Value::elements).into_iter().flatten().filter_map(|g| {
        let name = g.get("name").and_then(Value::as_str)?;
        Some(Part { name: base_name(name).into(), start: whole(&g, "start")?, count: whole(&g, "count")?, outline: name.ends_with(" outline") })
    }).collect()
}

/// A group's name without what the export adds for a part's shells (src/modeler/export-figure.mjs).
fn base_name(name: &str) -> &str {
    name.strip_suffix(" outline").or_else(|| name.strip_suffix(" inside")).unwrap_or(name)
}

/// How a part is saved in an effect: a hash of its name, so it holds when the model is made again (`partKey`, src/vfx-surge.mjs).
pub fn part_key(name: &str) -> u32 {
    let hash = name.bytes().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193));
    if hash <= NONE { hash + 2 } else { hash }
}

/// Words in a part's name that say it is hair or a cape (src/vfx-surge.mjs has the same, for what the panel shows).
const HAIR: [&str; 8] = ["hair", "strand", "bangs", "fringe", "ponytail", "pigtail", "braid", "side puff"];
const CAPE: [&str; 5] = ["cape", "cloak", "coat tail", "coattail", "scarf"];

/// Whether `part` is the hair that `choice` names ([`AUTO`], [`NONE`] or a part's key).
pub fn is_hair(part: &Part, choice: u32) -> bool {
    picked(part, choice, &HAIR)
}

fn picked(part: &Part, choice: u32, words: &[&str]) -> bool {
    match choice {
        AUTO => { let name = part.name.to_lowercase(); words.iter().any(|w| name.contains(w)) }
        NONE => false,
        key => part_key(&part.name) == key,
    }
}

// ------------------------------------------------------------ the model

type V3 = [f64; 3];
fn sub(a: V3, b: V3) -> V3 { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn add(a: V3, b: V3) -> V3 { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
fn scaled(a: V3, s: f64) -> V3 { [a[0] * s, a[1] * s, a[2] * s] }
fn dot(a: V3, b: V3) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn length(a: V3) -> f64 { norm(&a) }
fn unit(a: V3) -> V3 { let l = length(a); if l > 1e-9 { scaled(a, 1.0 / l) } else { [0.0, -1.0, 0.0] } }
fn cross(a: V3, b: V3) -> V3 { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }

/// One strand of hair: a lock, a spike, or a tuft of the crown that stands up only in the charge.
#[derive(Clone, Copy, Debug)]
struct Strand {
    root: V3,
    /// From the root to the tip as modelled: how far, and which way.
    reach: f64,
    along: V3,
    /// Which way it points when charged, how far round that is, and about what.
    aim: V3,
    turn: f64,
    axis: V3,
    /// How much longer it gets.
    longer: f64,
    /// How long it is for a head this big: a long strand waves along its length.
    long: f64,
    phase: f64,
    tuft: bool,
    /// A lock before the face, which turns as one piece and keeps its front to the front: it is often a flat sheet, and the back
    /// of that is only its outline.
    bangs: bool,
}

/// A point of the hair: how far along its strand (0 the root, 1 the tip) and how much it goes with it.
#[derive(Clone, Copy, Debug)]
struct Lock {
    vertex: u32,
    strand: u16,
    along: f32,
    share: f32,
    from_root: [f32; 3],
}

/// Something that hangs, a cape or a long head of hair: how long it is, how far back it hangs as modelled (an angle), and how much
/// higher it blows than a cape does.
#[derive(Clone, Debug)]
struct Fall {
    length: f64,
    lean: f64,
    lift: f64,
    folds: Vec<Fold>,
}

/// A point of a [`Fall`]: how far down it hangs, and where across.
#[derive(Clone, Copy, Debug)]
struct Fold {
    vertex: u32,
    /// Down from its top edge, and across from its middle, over its length.
    down: f64,
    across: f64,
    /// 1 in front of the body, where a coat swings forward rather than back.
    front: f64,
    /// A point of the outline: how far down and back it is from the point of the part it goes with, which it keeps to as that turns.
    beside: [f64; 2],
}

/// What a model's hair and cape do in an effect. See the module.
#[derive(Clone, Debug, Default)]
pub struct Plan {
    strands: Vec<Strand>,
    locks: Vec<Lock>,
    falls: Vec<Fall>,
}

/// Points of the parts chosen, the same place once, with the mesh vertices at each and those of its outline beside it (where they
/// are from it).
struct Surface {
    points: Vec<V3>,
    vertices: Vec<Vec<(u32, V3)>>,
    next: Vec<Vec<u32>>,
}

/// Hair this many times half a head's height from where it leaves the head is long.
const LONG: f64 = 2.2;

/// Most strands a head of hair has, and the points the hair about one is judged by.
const STRANDS: usize = 72;
const SAMPLE: usize = 600;

fn surface(mesh: &MeshPlan, chosen: &dyn Fn(&Part) -> bool) -> Surface {
    let mut out = Surface { points: Vec::new(), vertices: Vec::new(), next: Vec::new() };
    let mut at: HashMap<[i64; 3], u32> = HashMap::new();
    let mut of: HashMap<u32, u32> = HashMap::new();
    for part in mesh.parts.iter().filter(|p| !p.outline && chosen(p)) {
        let (from, to) = (part.start as usize * 3, (part.start as usize + part.count as usize) * 3);
        for t in mesh.indices.get(from..to).unwrap_or(&[]).as_chunks::<3>().0 {
            let ids = t.map(|v| {
                *of.entry(v).or_insert_with(|| {
                    let p: V3 = std::array::from_fn(|k| mesh.positions[v as usize * 3 + k]);
                    let id = *at.entry(p.map(|c| (c * 100.0).round() as i64)).or_insert_with(|| {
                        out.points.push(p);
                        out.vertices.push(Vec::new());
                        out.next.push(Vec::new());
                        out.points.len() as u32 - 1
                    });
                    out.vertices[id as usize].push((v, [0.0; 3]));
                    id
                })
            });
            for (a, b) in [(ids[0], ids[1]), (ids[1], ids[2]), (ids[2], ids[0])] {
                if a != b {
                    if !out.next[a as usize].contains(&b) { out.next[a as usize].push(b); }
                    if !out.next[b as usize].contains(&a) { out.next[b as usize].push(a); }
                }
            }
        }
    }
    // The outline goes with the nearest point of the part, so it stays around it however far that turns.
    if out.points.is_empty() {
        return out;
    }
    for part in mesh.parts.iter().filter(|p| p.outline && chosen(p)) {
        let (from, to) = (part.start as usize * 3, (part.start as usize + part.count as usize) * 3);
        for &v in mesh.indices.get(from..to).unwrap_or(&[]) {
            if of.contains_key(&v) {
                continue;
            }
            let p: V3 = std::array::from_fn(|k| mesh.positions[v as usize * 3 + k]);
            let away = |q: V3| { let d = sub(p, q); dot(d, d) };
            let near = (0..out.points.len()).min_by(|&a, &b| away(out.points[a]).total_cmp(&away(out.points[b]))).expect("it has points");
            of.insert(v, near as u32);
            out.vertices[near].push((v, sub(p, out.points[near])));
        }
    }
    out
}

/// The bone vertex `v` goes with most.
pub(crate) fn main_bone(mesh: &MeshPlan, v: usize) -> u32 {
    (0..mesh.counts[v] as usize).max_by(|&a, &b| mesh.weights[v * 4 + a].total_cmp(&mesh.weights[v * 4 + b])).map_or(u32::MAX, |k| mesh.slots[v * 4 + k])
}

/// The head the hair is on: its middle and half its height, from what else is on the hair's bone (a face), or the hair.
fn head(mesh: &MeshPlan, hair: &Surface) -> (V3, f64) {
    let mut votes: HashMap<u32, usize> = HashMap::new();
    let mut in_hair = vec![false; mesh.vertices];
    for &(v, _) in hair.vertices.iter().flatten() {
        in_hair[v as usize] = true;
        *votes.entry(main_bone(mesh, v as usize)).or_default() += 1;
    }
    let bounds = |points: &mut dyn Iterator<Item = V3>| points.fold(([f64::MAX; 3], [f64::MIN; 3], 0), |(lo, hi, n), p| (std::array::from_fn(|k| lo[k].min(p[k])), std::array::from_fn(|k| hi[k].max(p[k])), n + 1));
    let (hl, hh, _): (V3, V3, i32) = bounds(&mut hair.points.iter().copied());
    // Hair of many bones: its head is the bone of the others that the most of the hair is near the top of.
    let mut bones: Vec<(u32, usize)> = votes.into_iter().collect();
    bones.sort_unstable_by_key(|&(bone, n)| (std::cmp::Reverse(n), bone));
    for (bone, _) in bones {
        let (lo, hi, n): (V3, V3, i32) = bounds(&mut (0..mesh.vertices).filter(|&v| !in_hair[v] && main_bone(mesh, v) == bone).map(|v| std::array::from_fn(|k| mesh.positions[v * 3 + k])));
        let half = (hi[1] - lo[1]) / 2.0;
        // A head: no taller than the hair is wide twice over, and in it.
        if n >= 8 && half > 0.15 * (hh[0] - hl[0]) && half < 1.2 * (hh[0] - hl[0]) && hi[1] > hl[1] && lo[1] < hh[1] {
            // A face stops at the hairline: the skull goes on above it.
            return ([(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0 - half * 0.5, (hl[2].max(lo[2]) + hh[2].min(hi[2])) / 2.0], half * 1.3);
        }
    }
    let half = ((hh[0] - hl[0]) * 0.36).max(1e-3);
    ([(hl[0] + hh[0]) / 2.0, hl[1] + half * 1.1, (hl[2] + hh[2]) / 2.0], half)
}

fn hair(mesh: &MeshPlan, hair: &Surface, plan: &mut Plan) {
    let n = hair.points.len();
    if n < 4 {
        return;
    }
    let (c, r) = head(mesh, hair);
    let from_centre: Vec<V3> = hair.points.iter().map(|&p| scaled(sub(p, c), 1.0 / r)).collect();
    // How far each point sticks out from the hair about it.
    let step = (n / SAMPLE).max(1);
    let juts: Vec<f64> = (0..n).map(|i| {
        let (mut sum, mut weight) = ([0.0; 3], 0.0);
        for j in (0..n).step_by(step) {
            let d = sub(from_centre[j], from_centre[i]);
            let w = 1.0 - dot(d, d) / 0.64;
            if w > 0.0 {
                sum = add(sum, scaled(d, w));
                weight += w;
            }
        }
        if weight > 0.0 { -dot(scaled(sum, 1.0 / weight), unit(from_centre[i])) } else { 0.0 }
    }).collect();
    // The hair that lies on the head: near it, and not hanging before the face. What is not lies along a strand, whose root is
    // where the shortest way over the hair comes to the head.
    let on_head = |i: usize| { let d = from_centre[i]; length(d) < 1.3 && !(d[2] > 0.45 * length(d) && d[1] > -0.4) };
    let mut way = vec![f64::MAX; n];
    let mut roots = vec![u32::MAX; n];
    let mut queue = std::collections::BinaryHeap::new();
    for i in (0..n).filter(|&i| on_head(i)) {
        (way[i], roots[i]) = (0.0, i as u32);
        queue.push((std::cmp::Reverse(0u64), i as u32));
    }
    while let Some((std::cmp::Reverse(d), i)) = queue.pop() {
        if d as f64 / 1e6 > way[i as usize] + 1e-5 {
            continue;
        }
        for &j in &hair.next[i as usize] {
            let next = way[i as usize] + length(sub(from_centre[i as usize], from_centre[j as usize]));
            if next < way[j as usize] - 1e-6 {
                (way[j as usize], roots[j as usize]) = (next, roots[i as usize]);
                queue.push((std::cmp::Reverse((next * 1e6) as u64), j));
            }
        }
    }
    // Tips: points that stick out more than any near them, the boldest first.
    let mut order: Vec<usize> = (0..n).filter(|&i| juts[i] > 0.17 || way[i] > 0.5 && way[i] < f64::MAX && hair.next[i].iter().all(|&j| way[j as usize] <= way[i])).collect();
    let bold = |i: usize| juts[i] + if way[i] < f64::MAX { 0.5 * way[i] } else { 0.0 };
    order.sort_by(|&a, &b| bold(b).total_cmp(&bold(a)).then(a.cmp(&b)));
    let mut tips: Vec<usize> = Vec::new();
    for i in order {
        if tips.len() < STRANDS && tips.iter().all(|&t| length(sub(from_centre[t], from_centre[i])) > 0.42) {
            tips.push(i);
        }
    }
    // Hair down past the shoulders streams out as a cape does, all of it together, from where it leaves the head.
    let longest = way.iter().copied().filter(|w| *w < f64::MAX).fold(0.0, f64::max);
    if longest > LONG {
        let length = longest * r;
        let folds = (0..n).filter(|&i| way[i] < f64::MAX && way[i] > 0.0).flat_map(|i| {
            let p = hair.points[i];
            let fold = Fold { vertex: 0, down: way[i] / longest, across: (p[0] - c[0]) / length, front: smoothstep(0.2, 0.9, from_centre[i][2]), beside: [0.0; 2] };
            hair.vertices[i].iter().map(move |&(vertex, off)| Fold { vertex, beside: [off[1], -off[2]], ..fold })
        }).collect();
        plan.falls.push(Fall { length, lean: 0.1, lift: 1.4, folds });
    }
    // Locks that hang before the middle of the face all sweep one way: the way most of them hang.
    let parting = if (0..n).filter(|&i| way[i] > 0.0 && way[i] < f64::MAX && from_centre[i][2] > 0.45 * length(from_centre[i])).map(|i| from_centre[i][0]).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
    for &i in &tips {
        if longest > LONG && way[i] > 1.0 && way[i] < f64::MAX {
            continue;
        }
        let tip = hair.points[i];
        // A hair away from the head (a ponytail of its own) grows from the end of it nearest the head.
        let base = match roots[i] {
            u32::MAX => match (0..n).filter(|&j| length(sub(from_centre[j], from_centre[i])) > 0.3).min_by(|&a, &b| length(from_centre[a]).total_cmp(&length(from_centre[b]))) { Some(j) => hair.points[j], None => continue },
            root => hair.points[root as usize],
        };
        let root = add(base, scaled(unit(sub(c, base)), 0.3 * r));
        let d = sub(tip, root);
        let reach = length(d);
        let bangs = from_centre[i][2] > 0.45 * length(from_centre[i]);
        // A lock has one tip: another corner of it is not a lock of its own.
        if reach < 0.25 * r || bangs && plan.strands.iter().any(|s| s.bangs && length(sub(s.root, root)) < 0.1 * r && dot(s.along, d) > 0.3 * reach) {
            continue;
        }
        let long = reach / r;
        // Up, and out from the middle of the head: more up the higher it grows. Long hair is too heavy to stand: it streams out.
        let (dx, dz) = (tip[0] - c[0], tip[2] - c[2]);
        let flat = hypot(dx, dz);
        let (ox, oz) = if flat > 0.15 * r { (dx / flat, dz / flat) } else { (0.0, -1.0) };
        let high = (c[1] - base[1]) / r;
        let up = clamp(0.78 + high, 0.04, 1.5);
        // Bangs sweep up to their side, across the brow. The hair of the back turns only so far that it does not fold over itself.
        let side = if (tip[0] - c[0]).abs() > 0.3 * r { (tip[0] - c[0]).signum() } else { parting };
        let aim = if bangs { unit([side * (0.45 + 0.5 * ox.abs()), -up, 0.12]) } else { unit([ox, -up, oz]) };
        push_strand(plan, Strand { root, reach, along: scaled(d, 1.0 / reach), aim, turn: 0.0, axis: [0.0; 3], longer: 1.05 + 0.7 * clamp((1.5 - long) / 0.6, 0.0, 1.0), long, phase: 0.0, tuft: false, bangs }, if bangs { 2.7 } else { 1.25 });
    }
    let locks = plan.strands.len();
    // Tufts of the crown, spread over the top of the head where no lock grows, the highest first.
    let mut crown: Vec<usize> = (0..n).filter(|&i| on_head(i) && -from_centre[i][1] > 0.45 * length(from_centre[i]) && juts[i] > -0.02 && tips.iter().all(|&t| length(sub(from_centre[t], from_centre[i])) > 0.35)).collect();
    crown.sort_by(|&a, &b| from_centre[a][1].total_cmp(&from_centre[b][1]).then(a.cmp(&b)));
    let mut tufts: Vec<usize> = Vec::new();
    for i in crown {
        if plan.strands.len() < STRANDS && tufts.iter().all(|&t| length(sub(from_centre[t], from_centre[i])) > 0.46) {
            tufts.push(i);
            let along = unit(from_centre[i]);
            // Alternately leaning, so they do not stand like a brush.
            let lean = if tufts.len().is_multiple_of(2) { 0.35 } else { -0.2 };
            let reach = 0.45 * r;
            push_strand(plan, Strand { root: sub(hair.points[i], scaled(along, reach)), reach, along, aim: unit([along[0] * 1.3 + lean * 0.4, along[1] - 0.5, along[2] * 0.9 - 0.15 + lean * 0.3]), turn: 0.0, axis: [0.0; 3], longer: 2.2 + 0.6 * lean, long: 0.4, phase: 0.0, tuft: true, bangs: false }, 1.2);
        }
    }
    // Which strands each point goes with: as far along one as it is, less the further beside it.
    for (i, &p) in hair.points.iter().enumerate() {
        let mut shares: Vec<(usize, f64, f64)> = Vec::new();
        for (k, s) in plan.strands.iter().enumerate() {
            let d = sub(p, s.root);
            let (along, share) = if s.tuft {
                let away = length(sub(p, add(s.root, scaled(s.along, s.reach)))) / (0.44 * r);
                (1.0, (1.0 - away).max(0.0).powi(2))
            } else {
                let along = dot(d, s.along) / s.reach;
                let beside = length(sub(d, scaled(s.along, along * s.reach))) / r;
                let wide = 0.5 + 0.18 * clamp(s.long - 1.0, 0.0, 3.0);
                if s.bangs && !on_head(i) {
                    (clamp(along, 0.0, 1.05), smoothstep(0.75, 0.4, beside) * smoothstep(-0.05, 0.25, along))
                } else {
                    (clamp(along, 0.0, 1.05), smoothstep(wide, 0.12, beside) * smoothstep(0.12, 0.55, along) * if along > 1.3 { 0.0 } else { 1.0 })
                }
            };
            if share > 0.02 {
                shares.push((k, along, share));
            }
        }
        // A point at the end of a lock is that lock's; a crown's tuft leaves the locks alone.
        if shares.iter().any(|&(k, _, share)| k < locks && share > 0.3) {
            shares.retain(|&(k, _, _)| k < locks);
        }
        shares.sort_by(|a, b| b.2.total_cmp(&a.2).then(a.0.cmp(&b.0)));
        shares.truncate(3);
        let most = shares.first().map_or(0.0, |s| s.2);
        let sum: f64 = shares.iter().map(|s| s.2 * s.2).sum();
        // On the head it hardly moves but for what sticks out: no skin shows where hair was.
        for &(k, along, share) in &shares {
            let share = share * share / sum * most;
            let from_root = sub(p, plan.strands[k].root);
            plan.locks.extend(hair.vertices[i].iter().map(|&(vertex, off)| Lock { vertex, strand: k as u16, along: along as f32, share: share as f32, from_root: add(from_root, off).map(|v| v as f32) }));
        }
    }
}

fn push_strand(plan: &mut Plan, mut s: Strand, most: f64) {
    let across = cross(s.along, s.aim);
    s.turn = atan2(length(across), dot(s.along, s.aim)).min(most);
    s.axis = if length(across) > 1e-6 { unit(across) } else { [0.0, 0.0, 1.0] };
    s.phase = plan.strands.len() as f64 * 1.7;
    plan.strands.push(s);
}

fn cape(cape: &Surface, plan: &mut Plan) {
    let lo_hi = |k: usize| cape.points.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| (lo.min(p[k]), hi.max(p[k])));
    let ((left, right), (top, bottom)) = (lo_hi(0), lo_hi(1));
    let l = bottom - top;
    if cape.points.len() < 4 || l < 1e-3 {
        return;
    }
    let mean_z = |from: f64, to: f64| { let (sum, n) = cape.points.iter().filter(|p| (from..=to).contains(&((p[1] - top) / l))).fold((0.0, 0), |(s, n), p| (s + p[2], n + 1)); if n > 0 { sum / n as f64 } else { 0.0 } };
    let hem = mean_z(0.85, 1.0);
    // Where its neck is: what hangs in front of that is a coat's front.
    let middle = cape.points.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| if p[1] - top < 0.3 * l { (lo.min(p[2]), hi.max(p[2])) } else { (lo, hi) });
    let middle = (middle.0 + middle.1) / 2.0;
    let lean = clamp(atan2(middle.min(mean_z(0.0, 0.25)) - hem, l), 0.0, 0.8);
    let folds = cape.points.iter().enumerate().flat_map(|(i, p)| {
        let fold = Fold { vertex: 0, down: (p[1] - top) / l, across: (p[0] - (left + right) / 2.0) / l, front: smoothstep(0.02 * l, 0.12 * l, p[2] - middle), beside: [0.0; 2] };
        cape.vertices[i].iter().map(move |&(vertex, off)| Fold { vertex, beside: [off[1], -off[2]], ..fold })
    }).collect();
    plan.falls.push(Fall { length: l, lean, lift: 1.0, folds });
}

/// The plan of a mesh for the parts chosen as its hair and cape ([`AUTO`], [`NONE`] or a part's [`part_key`]); `None` when it has neither.
pub fn plan(mesh: &MeshPlan, hair_part: u32, cape_part: u32) -> Option<Arc<Plan>> {
    let mut out = Plan::default();
    let is_cape = |p: &Part| picked(p, cape_part, &CAPE);
    hair(mesh, &surface(mesh, &|p| picked(p, hair_part, &HAIR) && !(cape_part > NONE && is_cape(p))), &mut out);
    cape(&surface(mesh, &|p| is_cape(p) && !picked(p, hair_part, &HAIR)), &mut out);
    (!out.locks.is_empty() || !out.falls.is_empty()).then(|| Arc::new(out))
}

/// The plans of a mesh made so far, by the parts chosen: shared by every edit of a document that keeps the figure. Taken with one
/// attempt (D7: the page's thread waits on no lock); where it is held the plan is made again and not kept.
#[derive(Debug, Default)]
pub struct Plans(std::sync::Mutex<Vec<((u32, u32), Option<Arc<Plan>>)>>);

impl Clone for Plans {
    fn clone(&self) -> Plans {
        Plans::default()
    }
}

impl Plans {
    pub fn of(&self, mesh: &MeshPlan, hair_part: u32, cape_part: u32) -> Option<Arc<Plan>> {
        let key = (hair_part, cape_part);
        if let Some(found) = styk_doc::lock::once(&self.0).and_then(|plans| plans.iter().find(|(k, _)| *k == key).map(|(_, plan)| plan.clone())) {
            return found;
        }
        let made = plan(mesh, hair_part, cape_part);
        if let Some(mut plans) = styk_doc::lock::once(&self.0) {
            if plans.len() >= 8 {
                plans.clear();
            }
            plans.push((key, made.clone()));
        }
        made
    }
}

// ------------------------------------------------------------ the effect

/// How the hair and cape are while an effect lasts, once it has started: each state of it moves them its own way.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Feel {
    /// How far the hair stands up, and how far it floats instead.
    power: f64,
    float: f64,
    /// How hard its tips tremble, and how fast.
    shiver: f64,
    pace: f64,
    /// How far the cape blows back, how high its waves are and how fast they run.
    cape: f64,
    flap: f64,
    flap_pace: f64,
    /// A surge now and then that throws it all out again.
    surge: f64,
}

fn mood(mood: AuraMood) -> Feel {
    match mood {
        // As under water: it floats and drifts, and never stands.
        AuraMood::Calm => Feel { power: 0.1, float: 0.85, shiver: 0.0, pace: 0.55, cape: 0.42, flap: 0.62, flap_pace: 0.16, surge: 0.0 },
        AuraMood::Angry => CHARGED,
        // Higher, wilder and faster, thrown out again and again.
        AuraMood::Berserk => Feel { power: 1.18, float: 0.0, shiver: 2.4, pace: 1.35, cape: 1.35, flap: 1.35, flap_pace: 0.66, surge: 0.55 },
    }
}

/// A charged body: the hair stands in spikes whose tips tremble, the cape streams out behind.
const CHARGED: Feel = Feel { power: 1.0, float: 0.0, shiver: 1.0, pace: 1.0, cape: 1.0, flap: 1.0, flap_pace: 0.42, surge: 0.0 };
/// Dread: slow and heavy, held up by the weight of the air.
const HEAVY: Feel = Feel { power: 0.72, float: 0.2, shiver: 0.5, pace: 0.7, cape: 0.8, flap: 0.7, flap_pace: 0.2, surge: 0.0 };

/// Ticks before a lightning's start its hair already lifts, and after an effect's end until all of it hangs again.
pub const BEFORE: f64 = 22.0;
pub const AFTER: f64 = 22.0;

/// What a model's hair and cape do on one tick.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Now {
    /// The tick, which its waves run by, and where in them this figure is.
    pub time: f64,
    pub phase: f64,
    /// How far the hair floats up in slow waves (0 to 1), stands up in its spikes (1; over it for a moment in a burst) and is
    /// thrown out to the sides.
    pub float: f64,
    pub power: f64,
    pub wide: f64,
    pub shiver: f64,
    pub pace: f64,
    pub cape: f64,
    pub flap: f64,
    pub flap_pace: f64,
}

/// A burst `u` ticks ago: out in four ticks, too far, and back like a spring; and how much it still throws everything wide.
fn burst(u: f64) -> (f64, f64) {
    if u <= 0.0 { (0.0, 0.0) } else { (1.0 - exp(-u / 5.5) * cos(u * 0.62), exp(-u / 7.0) * smoothstep(0.0, 1.5, u)) }
}

/// How far an aura's start-up has the hair floating, standing and thrown wide, `age` ticks after it started (the beats of
/// [`crate::vfx::generated::flame::growth`]).
fn started(startup: Startup, age: f64) -> [f64; 3] {
    let ease = |a: f64, b: f64| smoothstep(a, b, age);
    match startup {
        Startup::None => [0.0, ease(-1.0, 5.0), 0.0],
        Startup::Rise => [ease(0.0, 16.0) * (1.0 - ease(20.0, 46.0)), ease(10.0, 46.0), 0.0],
        Startup::Burst => { let (power, wide) = burst(age - 48.0); [ease(4.0, 46.0) * (1.0 - ease(47.0, 52.0)), power, wide] }
        Startup::Sputter => {
            // Each sputter kicks it up and lets it fall; then it stays half up until the snap.
            let kicks = [(11.0, 4.0, 0.42), (22.0, 4.0, 0.55), (32.0, 6.0, 0.66), (42.0, 8.0, 0.80)].map(|(from, frames, size): (f64, f64, f64)| size * ease(from, from + 2.0) * (1.0 - ease(from + frames - 1.0, from + frames + 5.0))).into_iter().fold(0.0, f64::max);
            let (power, wide) = burst(age - 74.0);
            let held = 0.45 * ease(50.0, 56.0);
            [0.25 * ease(0.0, 12.0) * (1.0 - ease(50.0, 56.0)), kicks.max(held + (1.0 - held) * power), wide.max(0.5 * kicks * (1.0 - ease(50.0, 54.0)))]
        }
    }
}

impl Now {
    /// In an aura of `mood`, `age` ticks after its start-up began and `left` before its end (below 0 after it).
    pub fn aura(state: AuraMood, startup: Startup, age: f64, left: f64) -> Now {
        let feel = mood(state);
        let [float, power, wide] = started(startup, age);
        // A calm aura has no burst in it, however it starts.
        Now::with(feel, float, power, wide * if state == AuraMood::Calm { 0.25 } else { 1.0 }, age, left)
    }

    /// In a lightning of `style`, `age` ticks after it struck (below 0 before it).
    pub fn lightning(style: LightningStyle, age: f64, left: f64) -> Now {
        let (power, wide) = burst(age);
        match style {
            // A blow: blown away from it, and down again at once.
            LightningStyle::DarkImpact => {
                let down = 1.0 - smoothstep(5.0, 30.0, age);
                Now { time: age, power: 0.55 * power * down, wide: 1.3 * wide, shiver: down, pace: 1.0, cape: 1.1 * power * down, flap: down, flap_pace: 0.42, ..Now::default() }
            }
            LightningStyle::Dread => Now::with(HEAVY, smoothstep(0.0, 14.0, age) * (1.0 - smoothstep(12.0, 30.0, age)), smoothstep(6.0, 34.0, age), 0.0, age, left),
            // The air is charged before it strikes.
            LightningStyle::Volt => Now::with(CHARGED, smoothstep(-BEFORE, -1.0, age) * (1.0 - smoothstep(0.0, 4.0, age)), power, wide, age, left),
        }
    }

    fn with(feel: Feel, float: f64, power: f64, wide: f64, age: f64, left: f64) -> Now {
        let stay = smoothstep(-20.0, 2.0, left);
        // Surges, at uneven times.
        let surge = if feel.surge > 0.0 && power > 0.0 { let beat = age.rem_euclid(47.0); feel.surge * [3.0, 20.0, 31.0].into_iter().map(|at| burst(beat - at).1).fold(0.0, f64::max) * power.min(1.0) } else { 0.0 };
        Now {
            time: age, phase: 0.0,
            float: (float.max(feel.float * power.min(1.0))) * stay, power: feel.power * power * stay, wide: (wide + surge) * stay,
            shiver: feel.shiver, pace: feel.pace, cape: feel.cape * power * stay, flap: feel.flap, flap_pace: feel.flap_pace,
        }
    }

    /// Less of it, for an effect that fades or is faint.
    pub fn faded(self, share: f64) -> Now {
        Now { float: self.float * share, power: self.power * share, wide: self.wide * share, cape: self.cape * share, ..self }
    }

    /// How much of the hair and cape is the effect's: 0 as they would be without it.
    pub fn strength(&self) -> f64 {
        self.float.abs().max(self.power.abs()).max(self.wide.abs()).max(self.cape.abs())
    }
}

/// A model's plan and what the effect on it does now.
#[derive(Clone, Debug)]
pub struct Surge {
    pub plan: Arc<Plan>,
    pub now: Now,
}

impl PartialEq for Surge {
    fn eq(&self, other: &Surge) -> bool {
        Arc::ptr_eq(&self.plan, &other.plan) && self.now == other.now
    }
}

/// `d` turned by `angle` about the unit `axis`.
fn turned(d: V3, axis: V3, angle: f64) -> V3 {
    let (c, s) = (cos(angle), sin(angle));
    add(add(scaled(d, c), scaled(cross(axis, d), s)), scaled(axis, dot(axis, d) * (1.0 - c)))
}

impl Plan {
    /// Each vertex that moves now, with how far from where it was modelled: a vertex of several strands comes several times.
    fn moves(&self, now: &Now, mut put: impl FnMut(u32, V3)) {
        let t = now.time;
        if !self.locks.is_empty() && now.float.max(now.power.abs()).max(now.wide) > 1e-4 {
            // Where each strand's tip goes: its own swing about its root now.
            struct Swing { stand: (V3, f64), float: (V3, f64), grow: f64, lifted: f64, sway: V3 }
            let swings: Vec<Swing> = self.strands.iter().map(|s| {
                let ph = s.phase + now.phase;
                let p = now.pace;
                let shiver = 0.045 * now.shiver * now.power;
                let sway = 0.09 * now.power.min(1.0);
                let tremble = [
                    sin(t * 2.3 * p + ph) * shiver + sin(t * 0.33 * p + ph) * sway,
                    sin(t * 1.9 * p + ph * 2.0) * shiver + sin(t * 0.27 * p + ph * 1.3) * sway,
                    cos(t * 2.1 * p + ph) * shiver + cos(t * 0.3 * p + ph) * sway,
                ];
                let side = if s.aim[0].abs() > 0.1 { s.aim[0].signum() * 0.8 } else { 0.0 };
                let aim = unit(add(add(s.aim, tremble), [side * now.wide, 0.35 * now.wide * if s.tuft { 0.3 } else { 1.0 }, 0.0]));
                let swing = |to: V3, most: f64| {
                    if s.bangs {
                        // About the way the face looks, round by its side, so the front of the lock stays its front.
                        let turn = atan2(s.along[0] * to[1] - s.along[1] * to[0], s.along[0] * to[0] + s.along[1] * to[1]);
                        return ([0.0, 0.0, 1.0], turn.clamp(-most, most));
                    }
                    let across = cross(s.along, to); (if length(across) > 1e-6 { unit(across) } else { s.axis }, atan2(length(across), dot(s.along, to)).min(most))
                };
                // Floating: part of the way up, drifting.
                let drift = [sin(t * 0.16 * p + ph) * 0.4, sin(t * 0.11 * p + ph * 1.7) * 0.2, cos(t * 0.13 * p + ph) * 0.4];
                let up = unit(add([s.aim[0] * 0.6, s.aim[1] * 0.6 - 1.0, s.aim[2] * 0.6], drift));
                Swing { stand: swing(aim, s.turn + 0.5), float: swing(up, 2.4), grow: s.longer - 1.0, lifted: if s.tuft { 0.0 } else { 0.42 / (1.0 + 0.25 * (s.long - 1.5).max(0.0)) }, sway: tremble }
            }).collect();
            let (power, float) = (now.power.clamp(0.0, 1.3), now.float.clamp(0.0, 1.0));
            for lock in &self.locks {
                let (s, swing) = (&self.strands[lock.strand as usize], &swings[lock.strand as usize]);
                let d = lock.from_root.map(f64::from);
                let along = f64::from(lock.along);
                // Long hair does not swing as one: a wave runs down it.
                let wave = 0.16 * clamp(s.long - 1.4, 0.0, 2.0) * along * sin(t * 0.36 * now.pace - along * 4.2 + s.phase + now.phase) * power.max(0.5 * float).min(1.0);
                let stand = turned(d, swing.stand.0, swing.stand.1 * if s.bangs { 1.0 } else { (0.5 + 0.5 * along).min(1.0) } * power + wave);
                let stand = scaled(stand, 1.0 + swing.grow * power * along);
                let lifted = turned(d, swing.float.0, swing.float.1 * swing.lifted * if s.bangs { 0.8 } else { along } * float + 0.6 * wave);
                let lifted = scaled(lifted, 1.0 + 0.2 * float * along);
                // Standing takes over from floating as the power comes.
                let k = power.min(1.0);
                let to = add(scaled(stand, k), scaled(lifted, 1.0 - k));
                let to = add(to, scaled(swing.sway, 0.12 * s.reach * along));
                put(lock.vertex, scaled(sub(to, d), f64::from(lock.share)));
            }
        }
        let blown = now.cape.max(0.0);
        if !(blown > 1e-4 || now.float > 1e-4 || now.wide > 1e-4) {
            return;
        }
        for fall in &self.falls {
            let (l, base, lift) = (fall.length, fall.lean, fall.lift);
            let waves = blown.min(1.3) * now.flap;
            for fold in &fall.folds {
                const STEPS: usize = 16;
                let (f, x) = (fold.down, fold.across);
                let step = f / STEPS as f64;
                let (mut down, mut back, mut aside, mut turn) = (0.0, 0.0, 0.0, 0.0);
                for j in 0..STEPS {
                    let q = (j as f64 + 0.5) * step;
                    let angle = base
                        + lift * now.float * (0.30 * q + 0.24 * sin(5.0 * q - t * 0.16 + x * 2.3 + now.phase) * q)
                        + lift * blown * (0.62 + 0.40 * q) * smoothstep(0.0, 0.35, q)
                        + now.wide * (1.25 - 0.3 * lift) * smoothstep(0.0, 0.35, q)
                        + waves * (0.42 * sin(6.2 * q - t * now.flap_pace + x * 4.3 + now.phase) + 0.13 * sin(11.0 * q - t * now.flap_pace * 2.7 + x * 8.6)) * smoothstep(0.0, 0.5, q);
                    turn = angle - base;
                    down += cos(angle) * step * (1.0 + 0.16 * blown.min(1.0));
                    back += sin(angle) * step;
                    aside += step * (blown.min(1.2) * (clamp(x / 0.15, -1.0, 1.0) * 0.46 + 0.10 * sin(4.0 * q - t * 0.3 * now.flap_pace / 0.42 + now.phase)) + now.wide * 0.2 * clamp(x / 0.15, -1.0, 1.0));
                }
                // At rest the same sums give its place as modelled, so what is left is how far it moved. A coat's front swings forward.
                let (rest_down, rest_back) = (f * cos(base), f * sin(base));
                let forward = 1.0 - 1.5 * fold.front;
                let mut d = [aside * l, (down - rest_down) * l, -(back - rest_back) * forward * l];
                if fold.beside != [0.0; 2] {
                    let ([y, z], turn) = (fold.beside, turn * forward);
                    d[1] += y * (cos(turn) - 1.0) - z * sin(turn);
                    d[2] -= y * sin(turn) + z * (cos(turn) - 1.0);
                }
                put(fold.vertex, d);
            }
        }
    }

    /// How far each of a mesh's `vertices` is from where it was modelled.
    pub fn offsets(&self, now: &Now, vertices: usize) -> Vec<V3> {
        let mut out = vec![[0.0; 3]; vertices];
        self.moves(now, |v, d| if let Some(o) = out.get_mut(v as usize) { *o = add(*o, d) });
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A head 40 across on a bone of its own, short hair over it with a lock hanging before the face and a spike at the side, and a
    /// cape of five rows down the back, on another bone.
    fn model() -> MeshPlan {
        let (mut positions, mut indices, mut bones, mut parts): (Vec<f64>, Vec<u32>, Vec<u32>, Vec<Part>) = Default::default();
        let mut part = |name: &str, bone: u32, points: &[V3], quads: &[[u32; 4]]| {
            let (first, start) = (positions.len() as u32 / 3, indices.len() as u32 / 3);
            positions.extend(points.iter().flatten());
            bones.extend(points.iter().map(|_| bone));
            indices.extend(quads.iter().flat_map(|&[a, b, c, d]| [a, b, c, a, c, d]).map(|v| v + first));
            parts.push(Part { name: base_name(name).into(), start, count: quads.len() as u32 * 2, outline: name.ends_with(" outline") });
        };
        let ring = |radius: f64, rows: std::ops::Range<i32>| -> Vec<V3> { rows.flat_map(|i| (0..12).map(move |j| { let (a, b) = (f64::from(i) * 0.26, f64::from(j) * std::f64::consts::TAU / 12.0); [radius * a.sin() * b.sin(), -160.0 - radius * a.cos(), radius * a.sin() * b.cos()] })).collect() };
        let mesh = |rows: u32| -> Vec<[u32; 4]> { (0..rows - 1).flat_map(|i| (0..12).map(move |j| [i * 12 + j, i * 12 + (j + 1) % 12, i * 12 + 12 + (j + 1) % 12, i * 12 + 12 + j])).collect() };
        part("Face", 0, &ring(18.0, 1..11), &mesh(10));
        let mut hair = ring(20.0, 1..7);
        let mut faces = mesh(6);
        let n = hair.len() as u32;
        // The lock: two points across, down from the front of the lowest row. The spike: out from the side of it.
        hair.extend([[4.0, -152.0, 22.0], [-4.0, -152.0, 22.0], [2.0, -140.0, 22.0], [-2.0, -140.0, 22.0], [33.0, -160.0, 0.0], [33.0, -159.0, 0.0]]);
        faces.extend([[60, 61, n, n + 1], [n, n + 1, n + 3, n + 2], [62, 63, n + 4, n + 5]]);
        part("Hair", 0, &hair, &faces);
        let shell: Vec<V3> = hair.iter().map(|&p| add(p, scaled(unit(sub(p, [0.0, -160.0, 0.0])), 0.7))).collect();
        let cape: Vec<V3> = (0..5).flat_map(|i| (-2..=2).map(move |j| [f64::from(j) * (8.0 + 3.0 * f64::from(i)), -130.0 + 18.0 * f64::from(i), -8.0 - 2.0 * f64::from(i)])).collect();
        let rows: Vec<[u32; 4]> = (0..4).flat_map(|i| (0..4).map(move |j| [i * 5 + j, i * 5 + j + 1, i * 5 + j + 6, i * 5 + j + 5])).collect();
        part("Cape inside", 1, &cape, &rows);
        part("Hair outline", 0, &shell, &faces);
        let vertices = positions.len() / 3;
        MeshPlan {
            vertices, triangles: indices.len() / 3, positions, indices, parts,
            slots: bones.iter().flat_map(|&b| [b, 0, 0, 0]).collect(), weights: bones.iter().flat_map(|_| [1.0, 0.0, 0.0, 0.0]).collect(), counts: vec![1; vertices], bones: vec![0, 1],
            ..Default::default()
        }
    }
    const HAIR_AT: usize = 120;
    const LOCK: usize = HAIR_AT + 72 + 2;
    const SPIKE: usize = HAIR_AT + 72 + 4;
    const CAPE_AT: usize = HAIR_AT + 78;
    const SHELL_AT: usize = CAPE_AT + 25;

    fn at(plan: &Plan, now: Now) -> Vec<V3> {
        plan.offsets(&now, model().vertices)
    }
    const FOREVER: f64 = 1e9;

    /// The keys src/vfx-surge.mjs makes for the same names (tests/vfx-surge.test.mjs).
    #[test]
    fn a_part_is_known_by_the_key_the_panel_saves() {
        assert_eq!([part_key("Hair"), part_key("coat tail"), part_key("Плащ")], [1_424_250_329, 1_046_181_816, 1_934_421_075]);
    }

    #[test]
    fn hair_and_cape_are_found_by_name_or_picked() {
        let mesh = model();
        let moves = |hair, cape| {
            let Some(plan) = plan(&mesh, hair, cape) else { return (false, false) };
            let d = at(&plan, Now::lightning(LightningStyle::Volt, 40.0, FOREVER));
            (d[HAIR_AT..CAPE_AT].iter().any(|&d| d != [0.0; 3]), d[CAPE_AT..SHELL_AT].iter().any(|&d| d != [0.0; 3]))
        };
        assert_eq!([moves(AUTO, AUTO), moves(NONE, AUTO), moves(AUTO, NONE), moves(NONE, NONE)], [(true, true), (false, true), (true, false), (false, false)]);
        assert_eq!(moves(NONE, part_key("Cape")), (false, true));
        assert_eq!(moves(NONE, part_key("Skirt")), (false, false), "a part the model does not have");
    }

    /// Charged: the lock before the face turns up over the head, the spike stands higher, the hair on the back of the head
    /// stays on it, and the cape's hem blows back and up from an edge that stays where it is worn.
    #[test]
    fn a_charge_stands_the_hair_up_and_blows_the_cape_back() {
        let plan = plan(&model(), AUTO, AUTO).unwrap();
        let d = at(&plan, Now::lightning(LightningStyle::Volt, 45.0, FOREVER));
        assert!(d[LOCK][1] < -20.0, "the lock's tip rises: {:?}", d[LOCK]);
        assert!(d[SPIKE][1] < -4.0 && d[SPIKE][0] > -4.0, "the spike stands up: {:?}", d[SPIKE]);
        let nape = HAIR_AT + 5 * 12 + 6;
        assert!(length(d[nape]) < 0.3 * length(d[LOCK]), "the nape stays covered: {:?}", d[nape]);
        assert!((CAPE_AT..CAPE_AT + 5).all(|v| length(d[v]) < 1e-9), "its top edge is worn");
        let hem = d[CAPE_AT + 22];
        assert!(hem[2] < -20.0 && hem[1] < -8.0, "its hem streams out behind: {hem:?}");
        assert_eq!(at(&plan, Now::lightning(LightningStyle::Volt, 45.0, FOREVER)), d, "the same at the same tick");
        // The outline stays around the hair it goes with: 0.7 from it as modelled, and further only as the hair grows longer (2.4
        // times at most).
        let place = |v: usize| add(std::array::from_fn(|k| model().positions[v * 3 + k]), d[v]);
        for i in 0..78 {
            let gap = length(sub(place(SHELL_AT + i), place(HAIR_AT + i)));
            assert!(gap < 0.7 * 2.5, "point {i} of the outline is {gap} from the hair");
        }
    }

    /// Each state moves them its own way: calm floats and never stands, angry stands after its burst, berserk stands higher and
    /// never holds still; a blow is over at once; and all of it hangs again after the end.
    #[test]
    fn each_state_has_its_own_motion() {
        let plan = plan(&model(), AUTO, AUTO).unwrap();
        let rise = |now: Now| -at(&plan, now)[LOCK][1];
        let mean = |mood, startup| (0..60).map(|k| rise(Now::aura(mood, startup, 120.0 + f64::from(k), FOREVER))).sum::<f64>() / 60.0;
        let (calm, angry) = (mean(AuraMood::Calm, Startup::Rise), mean(AuraMood::Angry, Startup::Burst));
        assert!(calm > 1.0 && calm < 0.6 * angry, "calm {calm}, angry {angry}");
        let restless = |mood, startup| (0..60).map(|k| { let [a, b] = [0.0, 1.0].map(|o| at(&plan, Now::aura(mood, startup, 120.0 + f64::from(k) + o, FOREVER))); a.iter().zip(&b).map(|(&a, &b)| length(sub(a, b))).sum::<f64>() }).sum::<f64>();
        let [calm, angry, berserk] = [(AuraMood::Calm, Startup::Rise), (AuraMood::Angry, Startup::Burst), (AuraMood::Berserk, Startup::Sputter)].map(|(m, s)| restless(m, s));
        assert!(calm < 0.6 * angry && berserk > 1.5 * angry, "calm {calm}, angry {angry}, berserk {berserk}");
        // The start-up's beats: a burst at its 48th tick, and a sputter that falls between its kicks.
        let power = |mood, startup, age| Now::aura(mood, startup, age, FOREVER).power;
        assert!(power(AuraMood::Angry, Startup::Burst, 47.0) == 0.0 && power(AuraMood::Angry, Startup::Burst, 53.0) > 1.0);
        assert!(power(AuraMood::Berserk, Startup::Sputter, 14.0) > 0.4 && power(AuraMood::Berserk, Startup::Sputter, 21.0) < 0.02);
        // A blow blows it all away and lets it fall; lightning about to strike already lifts it.
        assert!(Now::lightning(LightningStyle::DarkImpact, 3.0, FOREVER).strength() > 0.5 && Now::lightning(LightningStyle::DarkImpact, 31.0, FOREVER).power == 0.0);
        assert!(rise(Now::lightning(LightningStyle::Volt, -2.0, FOREVER)) > 3.0);
        for now in [Now::aura(AuraMood::Berserk, Startup::None, 200.0, -AFTER), Now::lightning(LightningStyle::Dread, 100.0, -AFTER), Now::lightning(LightningStyle::Volt, -BEFORE, FOREVER)] {
            assert!(at(&plan, now).iter().all(|d| length(*d) < 1e-6), "{now:?}");
        }
    }
}
