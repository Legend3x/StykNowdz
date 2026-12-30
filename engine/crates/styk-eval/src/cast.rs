//! The shadows cast onto one face of a toon mesh (StykNowdz; docs/BLENDER-LITE.md "Toon look", docs/engine/spatial.md): which
//! parts of the face are in the light and which are not.
//!
//! Each casting triangle leaves a print on the face's plane, where the light would carry it ([`Ground::print`]). The prints of
//! a head or a tree are thousands of triangles side by side, so the face is not cut by each: an edge two prints share from
//! either side is no edge of the shadow, and what is left is the shadow's outline ([`outline`]), some fifty edges for a head
//! of three thousand triangles. The face is cut along that ([`shaded`]), and a part is in shadow when the outline goes round
//! it at least once.

/// A place on the face: its weights on the face's second and third corners (the first has the rest).
type Spot = [f64; 2];

/// A corner of a part of the face: its weights on the face's corners, and the line that cut it there ([`CORNER`] for a corner
/// of the face), by the keys of toon.rs.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Mark {
    pub(crate) weights: [f64; 3],
    pub(crate) line: u32,
}

/// The `line` of a corner of the face itself.
pub(crate) const CORNER: u32 = u32::MAX;

/// A convex part of the face, its corners in the face's winding.
pub(crate) type Part = Vec<Mark>;

/// The whole face as a part.
pub(crate) fn whole() -> Part {
    vec![Mark { weights: [1.0, 0.0, 0.0], line: CORNER }, Mark { weights: [0.0, 1.0, 0.0], line: CORNER }, Mark { weights: [0.0, 0.0, 1.0], line: CORNER }]
}

/// Where a casting triangle's shadow falls on a face's plane: up to four corners, turning the same way on every face.
#[derive(Clone, Debug)]
pub(crate) struct Print {
    /// The casting triangle's key (toon.rs `Casters`).
    pub(crate) caster: usize,
    /// Each corner, with which edge of the casting triangle leads on from it (3: where the plane cuts it).
    corners: [(Spot, u8); 4],
    count: usize,
}

/// A face's plane as the light meets it.
pub(crate) struct Ground {
    from: [f64; 3],
    across: [[f64; 3]; 2],
    normal: [f64; 3],
    facing: f64,
}

fn dot(p: [f64; 3], q: [f64; 3]) -> f64 {
    p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
}

fn cross(p: [f64; 3], q: [f64; 3]) -> [f64; 3] {
    [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
}

fn sub(p: [f64; 3], q: [f64; 3]) -> [f64; 3] {
    [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}

/// Twice the area of the triangle `a`, `b`, `p`: above 0 when `p` is to the left of the line from `a` to `b`.
fn side(a: Spot, b: Spot, p: Spot) -> f64 {
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}

impl Ground {
    /// The plane of a face with these corners under a light from `light`; none when the light only grazes it.
    pub(crate) fn of(corners: [[f64; 3]; 3], light: [f64; 3]) -> Option<Ground> {
        let (e, g) = (sub(corners[1], corners[0]), sub(corners[2], corners[0]));
        let normal = cross(e, g);
        let facing = dot(normal, light);
        let least = styk_math::norm(&normal) * styk_math::norm(&light) * 1e-6;
        if facing.is_nan() || facing.abs() <= least {
            return None;
        }
        Some(Ground { from: corners[0], across: [cross(g, light), cross(light, e)], normal, facing })
    }

    /// Where a point's shadow falls, and how far toward the light the point stands from the face's plane.
    fn below(&self, p: [f64; 3]) -> (Spot, f64) {
        let d = sub(p, self.from);
        // The sum with 0 makes a zero of either sign one number, as shared corners are matched by their bits.
        ([dot(d, self.across[0]) / self.facing + 0.0, dot(d, self.across[1]) / self.facing + 0.0], dot(d, self.normal) / self.facing)
    }

    /// The print of casting triangle `caster` with these corners: of what of it stands toward the light from the face. None
    /// when that is nothing, or falls beside the face.
    pub(crate) fn print(&self, caster: usize, triangle: [[f64; 3]; 3]) -> Option<Print> {
        let at = triangle.map(|p| self.below(p));
        let mut corners = [([0.0; 2], 3u8); 4];
        let mut count = 0;
        for i in 0..3 {
            let (a, b) = (at[i], at[(i + 1) % 3]);
            if a.1 > 0.0 {
                corners[count] = (a.0, i as u8);
                count += 1;
            }
            if (a.1 > 0.0) != (b.1 > 0.0) {
                // From the same end whichever triangle of the edge asks, so both find the same point.
                let (p, q) = if (a.0[0], a.0[1]) < (b.0[0], b.0[1]) { (a, b) } else { (b, a) };
                let s = p.1 / (p.1 - q.1);
                corners[count] = ([p.0[0] + (q.0[0] - p.0[0]) * s, p.0[1] + (q.0[1] - p.0[1]) * s], if a.1 > 0.0 { 3 } else { i as u8 });
                count += 1;
            }
        }
        if count < 3 {
            return None;
        }
        let spots = &corners[..count];
        if spots.iter().all(|(p, _)| p[0] <= 0.0) || spots.iter().all(|(p, _)| p[1] <= 0.0) || spots.iter().all(|(p, _)| p[0] + p[1] >= 1.0) {
            return None;
        }
        let area: f64 = (1..count - 1).map(|i| side(spots[0].0, spots[i].0, spots[i + 1].0)).sum();
        if area == 0.0 || !area.is_finite() {
            return None;
        }
        let turned = if area > 0.0 {
            corners
        } else {
            // Turned round, the edge that led on from a corner's neighbour leads on from the corner.
            let mut turned = corners;
            for i in 0..count {
                turned[i] = (corners[count - 1 - i].0, corners[(2 * count - 2 - i) % count].1);
            }
            turned
        };
        // The face wholly outside one of its edges.
        let print = Print { caster, corners: turned, count };
        if print.edges().any(|(p, q, _)| [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]].iter().all(|&corner| side(p, q, corner) <= 0.0)) {
            return None;
        }
        Some(print)
    }
}

impl Print {
    /// Whether it covers the whole face: every corner of the face well inside each of its edges.
    pub(crate) fn covers_face(&self) -> bool {
        self.edges().all(|(p, q, _)| [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]].iter().all(|&corner| side(p, q, corner) > 0.0))
    }

    /// Its edges, each with the key of its line among the casting triangles' (four a triangle).
    fn edges(&self) -> impl Iterator<Item = (Spot, Spot, u32)> + '_ {
        (0..self.count).map(|i| (self.corners[i].0, self.corners[(i + 1) % self.count].0, self.caster as u32 * 4 + self.corners[i].1 as u32))
    }
}

/// An edge of the shadow's outline, from the lesser of its ends to the greater: how many more prints lie to its left than to
/// its right (negative: to its right), and its line's key.
#[derive(Clone, Copy, Debug)]
struct Edge {
    from: Spot,
    to: Spot,
    turns: i32,
    line: u32,
}

/// The outline of the prints together: their edges but those two of them share from either side. `slots` is any list, taken over.
fn outline(prints: &[Print], slots: &mut Vec<u32>) -> Vec<Edge> {
    let order = |p: Spot, q: Spot| p[0].total_cmp(&q[0]).then(p[1].total_cmp(&q[1]));
    // Edges of the same ends meet in a table (`slots`: one past an edge's index, open addressing), as nearly all of them are
    // shared: only the outline's few are then put in order.
    let mut out: Vec<Edge> = Vec::with_capacity(prints.len() * 4);
    slots.clear();
    slots.resize((prints.len() * 8).next_power_of_two(), 0);
    for (p, q, line) in prints.iter().flat_map(Print::edges) {
        // Beside the face to its left, below it or above it an edge neither cuts it nor lies to the right of any of it (`turns`).
        if (p[0] <= 0.0 && q[0] <= 0.0) || (p[1] <= 0.0 && q[1] <= 0.0) || (p[1] >= 1.0 && q[1] >= 1.0) {
            continue;
        }
        let (from, to, turns) = match order(p, q) {
            std::cmp::Ordering::Less => (p, q, 1),
            std::cmp::Ordering::Greater => (q, p, -1),
            std::cmp::Ordering::Equal => continue,
        };
        let mut at = [from[0], from[1], to[0], to[1]].iter().fold(0u64, |h, &v| (h.rotate_left(5) ^ (v + 0.0).to_bits()).wrapping_mul(0x9e37_79b9_7f4a_7c15));
        at ^= at >> 32;
        loop {
            at &= slots.len() as u64 - 1;
            let slot = &mut slots[at as usize];
            if *slot == 0 {
                out.push(Edge { from, to, turns, line });
                *slot = out.len() as u32;
                break;
            }
            let edge = &mut out[*slot as usize - 1];
            if edge.from == from && edge.to == to {
                edge.turns += turns;
                edge.line = edge.line.min(line);
                break;
            }
            at += 1;
        }
    }
    out.retain(|edge| edge.turns != 0);
    out.sort_unstable_by(|a, b| order(a.from, b.from).then(order(a.to, b.to)));
    out
}

/// The part of an outline edge that lies in a part of the face, and which edge it is of.
#[derive(Clone, Copy)]
struct Piece {
    from: Spot,
    to: Spot,
    edge: u32,
}

fn spot(mark: &Mark) -> Spot {
    [mark.weights[1], mark.weights[2]]
}

/// Twice a part's area, in the face's own measure (the whole face's is 1).
fn area(part: &[Mark]) -> f64 {
    (1..part.len().saturating_sub(1)).map(|i| side(spot(&part[0]), spot(&part[i]), spot(&part[i + 1]))).sum()
}

/// The middle of a part, inside it as it is convex.
fn middle(part: &[Mark]) -> Spot {
    let first = spot(&part[0]);
    let (mut all, mut x, mut y) = (0.0, 0.0, 0.0);
    for i in 1..part.len() - 1 {
        let (p, q) = (spot(&part[i]), spot(&part[i + 1]));
        let k = side(first, p, q);
        all += k;
        x += k * (first[0] + p[0] + q[0]) / 3.0;
        y += k * (first[1] + p[1] + q[1]) / 3.0;
    }
    if all > 0.0 { [x / all, y / all] } else { first }
}

/// A part cut along a line (`values`: its distance to the left of the line at each corner of the face) into what is to its left
/// or on it and what is to its right.
pub(crate) fn split(part: &[Mark], values: [f64; 3], line: u32) -> (Part, Part) {
    let value = |m: &Mark| m.weights[0] * values[0] + m.weights[1] * values[1] + m.weights[2] * values[2];
    let (mut left, mut right) = (Vec::with_capacity(part.len() + 1), Vec::with_capacity(part.len() + 1));
    for i in 0..part.len() {
        let (p, q) = (part[i], part[(i + 1) % part.len()]);
        let (vp, vq) = (value(&p), value(&q));
        if vp >= 0.0 { left.push(p) } else { right.push(p) }
        if (vp >= 0.0) != (vq >= 0.0) {
            let s = vp / (vp - vq);
            // On an edge of the face it stays exactly there: the weight of the corner across is 0.
            let weights = std::array::from_fn(|k| if p.weights[k] == 0.0 && q.weights[k] == 0.0 { 0.0 } else { p.weights[k] + (q.weights[k] - p.weights[k]) * s });
            let cut = Mark { weights, line };
            left.push(cut);
            right.push(cut);
        }
    }
    (left, right)
}

/// Adds the pieces that lie in a convex part to `out`.
fn within(part: &[Mark], pieces: &[Piece], out: &mut Vec<Piece>) {
    'pieces: for piece in pieces {
        let (mut a, mut b) = (0.0f64, 1.0f64);
        for i in 0..part.len() {
            let (u, v) = (spot(&part[i]), spot(&part[(i + 1) % part.len()]));
            let (p, q) = (side(u, v, piece.from), side(u, v, piece.to));
            if p <= 0.0 && q <= 0.0 {
                continue 'pieces;
            }
            if p < 0.0 {
                a = a.max(p / (p - q));
            } else if q < 0.0 {
                b = b.min(p / (p - q));
            }
        }
        if b > a {
            let at = |s: f64| [piece.from[0] + (piece.to[0] - piece.from[0]) * s, piece.from[1] + (piece.to[1] - piece.from[1]) * s];
            out.push(Piece { from: if a > 0.0 { at(a) } else { piece.from }, to: if b < 1.0 { at(b) } else { piece.to }, edge: piece.edge });
        }
    }
}

/// How many times the outline goes round a point: the edges a ray from it toward greater first weights crosses.
fn turns(p: Spot, edges: &[Edge], rays: &[u32]) -> i32 {
    let mut all = 0;
    for &i in rays {
        let edge = &edges[i as usize];
        let (up, down) = (edge.to[1] > p[1], edge.from[1] > p[1]);
        if up == down {
            continue;
        }
        let d = side(edge.from, edge.to, p);
        if up && d > 0.0 {
            all += edge.turns;
        } else if !up && d < 0.0 {
            all -= edge.turns;
        }
    }
    all
}

/// What is left to do for a part: cut it along the outline's pieces in it (`rays`: where in the list of [`shaded`] the edges a ray
/// from it may cross are), or put it back whole when all of it turned out lit, or all of it in shadow (`lit`, `dark`: how many parts of each there were before).
enum Step {
    Cut { part: Part, pieces: Vec<Piece>, rays: (usize, usize) },
    Join { part: Part, lit: usize, dark: usize },
}

/// The lists [`shaded`] works in, kept from one face to the next: a character's shadows are cut face by face, thousands a frame.
#[derive(Default)]
pub(crate) struct Room {
    slots: Vec<u32>,
    reach: Vec<[f64; 3]>,
    rays: Vec<u32>,
    steps: Vec<Step>,
    /// Lists of pieces done with.
    spare: Vec<Vec<Piece>>,
}

/// How many edges are weighed for the next cut.
const TRIES: usize = 8;

/// `part` of a face cut into what is in the light and what the prints put in shadow. Every part is convex, and `key` gives a
/// line's key among the face's from its key among the casting triangles'.
pub(crate) fn shaded(part: Part, prints: &[Print], room: &mut Room, key: impl Fn(u32) -> u32) -> (Vec<Part>, Vec<Part>) {
    let Room { slots, reach, rays, steps, spare } = room;
    let (mut lit, mut dark) = (Vec::new(), Vec::new());
    let edges = outline(prints, slots);
    // Closer than this is on the line: a ten-billionth of the shadow's size on the face.
    let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for p in edges.iter().flat_map(|e| [e.from, e.to]) {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let near = 1e-10 * (hi[0] - lo[0]).max(hi[1] - lo[1]).clamp(1e-9, 1.0);
    let mut all = spare.pop().unwrap_or_default();
    all.clear();
    all.extend(edges.iter().enumerate().map(|(i, e)| Piece { from: e.from, to: e.to, edge: i as u32 }));
    let mut pieces = spare.pop().unwrap_or_default();
    pieces.clear();
    within(&part, &all, &mut pieces);
    spare.push(all);
    // How far right each edge reaches, and how low and how high it is.
    reach.clear();
    reach.extend(edges.iter().map(|e| [e.from[0].max(e.to[0]), e.from[1].min(e.to[1]), e.from[1].max(e.to[1])]));
    // The edges a ray from each part being cut may cross, the whole's first, each part's own picked out of those of the part it is of.
    rays.clear();
    rays.extend(0..edges.len() as u32);
    steps.clear();
    steps.push(Step::Cut { part, pieces, rays: (0, edges.len()) });
    while let Some(step) = steps.pop() {
        let (part, mut pieces, (start, end)) = match step {
            Step::Join { part, lit: were_lit, dark: were_dark } => {
                if lit.len() == were_lit {
                    dark.truncate(were_dark);
                    dark.push(part);
                } else if dark.len() == were_dark {
                    lit.truncate(were_lit);
                    lit.push(part);
                }
                continue;
            }
            Step::Cut { part, pieces, rays } => (part, pieces, rays),
        };
        let (mut left, mut low, mut high) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for p in part.iter().map(spot) {
            left = left.min(p[0]);
            low = low.min(p[1]);
            high = high.max(p[1]);
        }
        // What stood past them was of a part done with.
        rays.truncate(end);
        for at in start..end {
            let i = rays[at];
            let [right, bottom, top] = reach[i as usize];
            if right >= left && top >= low && bottom <= high {
                rays.push(i);
            }
        }
        let own = (end, rays.len());
        if pieces.is_empty() {
            if turns(middle(&part), &edges, &rays[own.0..own.1]) > 0 { dark.push(part) } else { lit.push(part) }
            spare.push(pieces);
            continue;
        }
        // Along the edge, of a few, whose line cuts the fewest others and parts them most evenly.
        let tries = pieces.len().min(TRIES);
        let distances = |edge: u32| {
            let e = &edges[edge as usize];
            let length = ((e.to[0] - e.from[0]).powi(2) + (e.to[1] - e.from[1]).powi(2)).sqrt();
            move |p: Spot| side(e.from, e.to, p) / length
        };
        let cost = |edge: u32| {
            let from = distances(edge);
            let (mut before, mut after, mut across) = (0i64, 0i64, 0i64);
            for piece in &pieces {
                let (p, q) = (from(piece.from), from(piece.to));
                if p.abs() <= near && q.abs() <= near {
                    continue;
                }
                if p >= -near && q >= -near {
                    before += 1;
                } else if p <= near && q <= near {
                    after += 1;
                } else {
                    across += 1;
                }
            }
            across * 4 + (before - after).abs()
        };
        let edge = (0..tries).map(|k| pieces[(2 * k + 1) * pieces.len() / (2 * tries)].edge).min_by_key(|&edge| cost(edge)).expect("there is a piece");
        let from = distances(edge);
        pieces.retain(|p| p.edge != edge && !(from(p.from).abs() <= near && from(p.to).abs() <= near));
        let (past, short) = split(&part, [from([0.0, 0.0]), from([1.0, 0.0]), from([0.0, 1.0])], key(edges[edge as usize].line));
        let some = |part: &Part| part.len() >= 3 && area(part) > near * near;
        if !some(&past) || !some(&short) {
            // Its line only grazes the part.
            steps.push(Step::Cut { part, pieces, rays: own });
            continue;
        }
        steps.push(Step::Join { part, lit: lit.len(), dark: dark.len() });
        for half in [short, past] {
            let mut its = spare.pop().unwrap_or_default();
            its.clear();
            within(&half, &pieces, &mut its);
            steps.push(Step::Cut { part: half, pieces: its, rays: own });
        }
        spare.push(pieces);
    }
    (lit, dark)
}

/// Whether a point's way to the light passes through a triangle, and how clearly: the least of its weights on the corners and
/// the way to it, below 0 when it misses.
#[cfg(test)]
pub(crate) fn covers(triangle: [[f64; 3]; 3], p: [f64; 3], light: [f64; 3]) -> f64 {
    let ground = Ground::of(triangle, light);
    ground.map_or(-1.0, |g| {
        let ([s, t], toward) = g.below(p);
        s.min(t).min(1.0 - s - t).min(-toward)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A ball of `rings` × `around` × 2 triangles, bumpy by `bumps`.
    fn ball(rings: usize, around: usize, middle: [f64; 3], radius: f64, bumps: f64) -> Vec<[[f64; 3]; 3]> {
        let at = |i: usize, j: usize| {
            let (a, b) = ((i % around) as f64 / around as f64 * std::f64::consts::TAU, j as f64 / rings as f64 * std::f64::consts::PI);
            let r = radius * (1.0 + bumps * (a * 5.0).sin() * (b * 4.0).sin());
            [middle[0] + r * b.sin() * a.cos(), middle[1] - r * b.cos(), middle[2] + r * b.sin() * a.sin()]
        };
        (0..rings).flat_map(|j| (0..around).map(move |i| (i, j))).flat_map(|(i, j)| [[at(i, j), at(i + 1, j), at(i, j + 1)], [at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]]).collect()
    }

    fn holds(part: &Part, p: Spot) -> bool {
        (0..part.len()).all(|i| side(spot(&part[i]), spot(&part[(i + 1) % part.len()]), p) >= -1e-12)
    }

    #[test]
    fn a_face_is_cut_into_exactly_what_is_lit_and_what_is_in_shadow() {
        let mut seed = 0x2545_f491_4f6c_dd1du64;
        let mut random = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % 1_000_003) as f64 / 1_000_003.0
        };
        let loose: Vec<[[f64; 3]; 3]> = (0..40)
            .map(|_| {
                let at = [random() * 60.0 - 30.0, random() * 60.0 - 60.0, random() * 60.0 - 30.0];
                std::array::from_fn(|_| std::array::from_fn(|k| at[k] + random() * 16.0 - 8.0))
            })
            .collect();
        let light = [-0.6, -0.7, 0.39];
        let faces = [
            [[-500.0, 0.0, -500.0], [500.0, 0.0, -500.0], [0.0, 0.0, 600.0]],
            [[-30.0, 0.0, -30.0], [90.0, 0.0, -20.0], [10.0, 0.0, 80.0]],
            [[90.0, 0.0, -20.0], [-30.0, 0.0, -30.0], [10.0, 0.0, 80.0]],
            [[20.0, -30.0, -20.0], [60.0, 10.0, -10.0], [30.0, 5.0, 60.0]],
        ];
        // A ball over the floor, one half in it, a bumpy one that shades itself, and triangles strewn about.
        let casts = [ball(16, 24, [0.0, -60.0, 0.0], 20.0, 0.0), ball(16, 24, [0.0, 0.0, 0.0], 20.0, 0.0), ball(24, 32, [0.0, -60.0, 0.0], 20.0, 0.5), loose];
        let mut seen = [0usize; 2];
        for (c, triangles) in casts.iter().enumerate() {
            for (f, face) in faces.iter().enumerate() {
                let ground = Ground::of(*face, light).unwrap();
                let prints: Vec<Print> = triangles.iter().enumerate().filter_map(|(i, &t)| ground.print(i, t)).collect();
                let (lit, dark) = shaded(whole(), &prints, &mut Room::default(), |line| line);
                let sum: f64 = lit.iter().chain(&dark).map(|p| area(p)).sum();
                assert!((sum - 1.0).abs() < 1e-9, "cast {c} on face {f}: the parts cover the face: {sum}");
                let (mut lo, mut hi) = ([1.0f64; 2], [0.0f64; 2]);
                for (p, _) in prints.iter().flat_map(|p| &p.corners[..p.count]) {
                    for k in 0..2 {
                        lo[k] = lo[k].min(p[k]);
                        hi[k] = hi[k].max(p[k]);
                    }
                }
                for _ in 0..400 {
                    let p = [lo[0] + random() * (hi[0] - lo[0]), lo[1] + random() * (hi[1] - lo[1])];
                    if p[0] <= 0.0 || p[1] <= 0.0 || p[0] + p[1] >= 1.0 {
                        continue;
                    }
                    let place: [f64; 3] = std::array::from_fn(|k| face[0][k] * (1.0 - p[0] - p[1]) + face[1][k] * p[0] + face[2][k] * p[1]);
                    let clear = triangles.iter().map(|&t| covers(t, place, light)).fold(f64::NEG_INFINITY, f64::max);
                    // Too near a triangle's edge to say.
                    if clear.abs() < 1e-7 {
                        continue;
                    }
                    let shadow = clear > 0.0;
                    seen[usize::from(shadow)] += 1;
                    assert_eq!((dark.iter().any(|q| holds(q, p)), lit.iter().any(|q| holds(q, p))), (shadow, !shadow), "cast {c} on face {f} at {p:?}");
                }
            }
        }
        assert!(seen[0] > 500 && seen[1] > 500, "lit and shaded places alike: {seen:?}");
    }

    #[test]
    fn a_finely_made_shape_cuts_a_big_face_along_its_outline_alone() {
        let face = [[-500.0, 0.0, -500.0], [500.0, 0.0, -500.0], [0.0, 0.0, 600.0]];
        let light = [-0.6, -0.7, 0.39];
        let ground = Ground::of(face, light).unwrap();
        let parts = |rings: usize, around: usize| {
            let prints: Vec<Print> = ball(rings, around, [0.0, -60.0, 0.0], 20.0, 0.0).into_iter().enumerate().filter_map(|(i, t)| ground.print(i, t)).collect();
            assert!(prints.len() > rings * around, "it casts: {}", prints.len());
            let (lit, dark) = shaded(whole(), &prints, &mut Room::default(), |line| line);
            lit.len() + dark.len()
        };
        // Four times the triangles, twice the outline: 720 and 2,976 of them, about 40 and 80 parts.
        assert!(parts(16, 24) < 100, "{}", parts(16, 24));
        assert!(parts(32, 48) < 200, "{}", parts(32, 48));
    }
}
