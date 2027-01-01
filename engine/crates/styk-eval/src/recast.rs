//! Cast shadows kept from one build of a mesh to the next (StykNowdz; docs/engine/spatial.md "Shadows kept between builds").
//!
//! Cutting a face along the shadows that fall on it is most of what a shadowed scene costs, and between two frames of a
//! drag, or of a character walking past a set, few faces see their shadows change. A build keeps how it cut each face
//! ([`Cuts`]), with the points and the casting triangles it was cut from. The next build of the same model finds which
//! points and casting triangles moved ([`Kept`]), and cuts again only the faces that moved and those a shadow that moved
//! falls on, or fell on. The cut of a face depends on its corners, the light and the shadows on it alone, so the faces are
//! the ones a build that kept nothing makes.

use std::sync::Arc;

use crate::cast::{Mark, Parts, Print, Room};
use styk_doc::fast::{FastMap, FastSet};

use crate::spatial::{Faces, MeshGeometry, Posed};
use crate::toon::{Caster, Casters, ToonPlan, NO_CORNERS};

/// A casting triangle of another model, with its place among all those its layer's other models cast.
pub type Foreign = (u32, [[f64; 3]; 3]);

/// What the shadows left of a face.
#[derive(Debug, Clone)]
pub(crate) enum Cut {
    /// None falls on it.
    Free,
    /// One covers it.
    Covered,
    Parts(Arc<Parts>),
    /// The near plane cut it too: it is cut again each time.
    Clipped,
}

impl Cut {
    /// What these shadows leave of `part` of a face (the whole of it, or what the near plane leaves). `room` is any, taken over.
    pub(crate) fn of(part: &[Mark], prints: &[Print], room: &mut Room) -> Cut {
        if prints.is_empty() {
            Cut::Free
        } else if prints.iter().any(Print::covers_face) {
            Cut::Covered
        } else {
            Cut::Parts(Arc::new(crate::cast::shaded(part, prints, room, |line| crate::toon::KEY_CAST + line)))
        }
    }

    pub(crate) fn is_free(&self) -> bool {
        matches!(self, Cut::Free)
    }
}

/// The cuts shadows and tones make on a mesh's edges, by edge (its ends in the mesh's order) and line: made once, so both faces
/// of an edge share it. Those of the last build are kept apart, and hold until the casting triangle of their line moves.
#[derive(Debug, Default, Clone)]
pub(crate) struct EdgeCuts {
    kept: Option<Arc<EdgeMap>>,
    /// The casting triangles that moved since `kept` was made.
    stirred: FastSet<u32>,
    made: EdgeMap,
}

/// By the ends of an edge and a line: the vertex of the cut, and how far along the edge it is.
type EdgeMap = FastMap<(u32, u32, u32), (u32, f64)>;

impl EdgeCuts {
    /// The casting triangle a line is an edge of.
    fn caster(line: u32) -> Option<u32> {
        line.checked_sub(crate::toon::KEY_CAST).map(|line| line / 4)
    }

    pub(crate) fn get(&self, (lo, hi, line): (usize, usize, u32)) -> Option<(u32, f64)> {
        let key = (lo as u32, hi as u32, line);
        self.made.get(&key).or_else(|| self.kept.as_ref()?.get(&key).filter(|_| !Self::caster(line).is_some_and(|c| self.stirred.contains(&c)))).copied()
    }

    pub(crate) fn insert(&mut self, (lo, hi, line): (usize, usize, u32), at: u32, along: f64) {
        self.made.insert((lo as u32, hi as u32, line), (at, along));
    }

    fn bytes(&self) -> usize {
        (self.made.len() + self.kept.as_ref().map_or(0, |kept| kept.len())) * 32 + self.stirred.len() * 8
    }

    /// How many this build made.
    #[cfg(test)]
    pub(crate) fn made(&self) -> usize {
        self.made.len()
    }

    /// Those that hold for the next build, once these casting triangles moved.
    fn after(&self, stirred: &FastSet<u32>) -> EdgeCuts {
        let holds = |key: &(u32, u32, u32)| !Self::caster(key.2).is_some_and(|c| stirred.contains(&c));
        EdgeCuts { kept: self.kept.clone(), stirred: self.stirred.union(stirred).copied().collect(), made: self.made.iter().filter(|(key, _)| holds(key)).map(|(k, v)| (*k, *v)).collect() }
    }

    /// Ready to be kept: in one map, unless what this build made is little beside it.
    fn settled(mut self) -> EdgeCuts {
        if self.kept.as_ref().is_some_and(|kept| self.made.len() * 4 <= kept.len()) {
            return self;
        }
        if let Some(kept) = self.kept.take() {
            let stirred = &self.stirred;
            for (key, cut) in kept.iter().filter(|(key, _)| !Self::caster(key.2).is_some_and(|c| stirred.contains(&c))) {
                self.made.entry(*key).or_insert(*cut);
            }
        }
        EdgeCuts { kept: Some(Arc::new(self.made)), ..Default::default() }
    }
}

/// Where a build put each face, for the next one to copy those that stay ([`Copying`]).
#[derive(Debug, Default)]
pub(crate) struct Laid {
    /// How many of the mesh's triangles came before each face's own, and before the ink lines.
    pub(crate) starts: Vec<u32>,
    pub(crate) edges: EdgeCuts,
    /// How many points it had when its faces were last all made.
    pub(crate) whole: usize,
}

/// A build of a mesh in the very pose of its last one, where only the shadows others cast on it changed: the faces they do not
/// touch are copied from it, points and all, and the others made again among them.
pub(crate) struct Copying<'a> {
    pub(crate) mesh: &'a MeshGeometry,
    cuts: &'a Cuts,
    /// Which faces are made again.
    pub(crate) again: Vec<bool>,
    /// The first face not copied yet.
    next: usize,
}

impl Copying<'_> {
    /// How each face was cut: as those copied still are.
    pub(crate) fn cuts(&self) -> Vec<Option<Cut>> {
        self.cuts.faces.clone()
    }

    /// Copies the faces up to `t`, and notes where they are in `starts`.
    pub(crate) fn up_to(&mut self, t: usize, faces: &mut Faces, starts: &mut Vec<u32>) {
        let (from, to) = (self.cuts.laid.starts[self.next], self.cuts.laid.starts[t]);
        let shift = faces.count() as u32;
        starts.extend(self.cuts.laid.starts[self.next..t].iter().map(|&at| at - from + shift));
        faces.copy(self.mesh, from as usize..to as usize);
        self.next = t + 1;
    }

    /// Copies the rest, ink lines and all.
    pub(crate) fn rest(mut self, faces: &mut Faces, starts: &mut Vec<u32>) {
        let triangles = self.cuts.laid.starts.len() - 1;
        if self.next <= triangles {
            self.up_to(triangles, faces, starts);
        }
        starts.push(faces.count() as u32);
        faces.copy(self.mesh, self.cuts.laid.starts[triangles] as usize..self.mesh.materials.len());
        faces.spans(self.mesh);
    }
}

/// The last build of a mesh: how shadows cut it, and its faces, when they may be copied.
#[derive(Clone, Copy)]
pub struct Before<'a> {
    pub cuts: &'a Cuts,
    pub mesh: Option<&'a MeshGeometry>,
}

/// How a build cut a mesh's faces, and what it cut them from.
#[derive(Debug)]
pub struct Cuts {
    posed: Arc<Posed>,
    light: [f64; 3],
    foreign: Vec<Foreign>,
    /// The mesh's own casting triangles in their grid, if a face asked for it (`None` in it when it has none).
    own: Option<Option<Arc<Casters>>>,
    /// By triangle; `None` for one that was not looked at (turned away, or in its own shadow).
    faces: Vec<Option<Cut>>,
    laid: Laid,
}

impl Cuts {
    /// About how much memory it holds.
    pub fn bytes(&self) -> usize {
        let parts: usize = self.faces.iter().map(|cut| match cut { Some(Cut::Parts(parts)) => parts.bytes() + 48, _ => 0 }).sum();
        parts + self.posed.bytes() + self.foreign.len() * size_of::<Foreign>() + self.faces.len() * size_of::<Option<Cut>>() + self.own.iter().flatten().map(|own| own.bytes()).sum::<usize>() + self.laid.starts.len() * 4 + self.laid.edges.bytes()
    }

    /// These of a mesh whose faces were put in another order once they were made ([`MeshGeometry::split`]): how each was cut, not where
    /// it is.
    pub(crate) fn without_places(mut self) -> Cuts {
        self.laid = Laid::default();
        self
    }
}

/// What of the last build's cuts still holds.
pub(crate) struct Kept<'a> {
    cuts: &'a Cuts,
    /// Which points moved; `None` when none did.
    moved: Option<Vec<bool>>,
    /// The casting triangles that moved, came or went, where they were and where they are.
    stirred: Option<Casters>,
    /// Their keys.
    keys: FastSet<u32>,
}

impl<'a> Kept<'a> {
    /// What holds of `cuts` for the same mesh posed as `posed` under `light`, with `foreign` cast on it. `None` when the
    /// light turned or nearly all of it moved, and it is as soon cut anew.
    pub(crate) fn of(cuts: &'a Cuts, toon: &ToonPlan, indices: &[u32], posed: &Arc<Posed>, light: [f64; 3], foreign: &[Foreign]) -> Option<Kept<'a>> {
        let (was, now) = (cuts.posed.view(), posed.view());
        if cuts.light.map(f64::to_bits) != light.map(f64::to_bits) || was.len() != now.len() || cuts.faces.len() != indices.len() / 3 {
            return None;
        }
        let moved = (!Arc::ptr_eq(&cuts.posed, posed)).then(|| was.chunks_exact(3).zip(now.chunks_exact(3)).map(|(p, q)| p != q).collect::<Vec<bool>>()).filter(|moved| moved.contains(&true));
        if moved.as_ref().is_some_and(|moved| moved.iter().filter(|&&m| m).count() * 8 > moved.len() * 7) {
            return None;
        }
        let mut stirred = Vec::new();
        if let Some(moved) = &moved {
            for t in (0..toon.casts.len()).filter(|&t| toon.casts[t]) {
                let corners: [usize; 3] = std::array::from_fn(|k| indices[t * 3 + k] as usize);
                if corners.iter().any(|&v| moved[v]) {
                    for points in [was, now] {
                        stirred.push((t, corners, corners.map(|v| [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]])));
                    }
                }
            }
        }
        let triangles = indices.len() / 3;
        let mut add = |(i, p): Foreign| stirred.push((triangles + i as usize, NO_CORNERS, p));
        let (mut a, mut b) = (cuts.foreign.iter().copied().peekable(), foreign.iter().copied().peekable());
        loop {
            match (a.peek().copied(), b.peek().copied()) {
                (Some(p), Some(q)) if p.0 == q.0 => {
                    if p.1 != q.1 {
                        add(p);
                        add(q);
                    }
                    a.next();
                    b.next();
                }
                (Some(p), q) if q.is_none_or(|q| p.0 < q.0) => {
                    add(p);
                    a.next();
                }
                (_, Some(q)) => {
                    add(q);
                    b.next();
                }
                _ => break,
            }
        }
        let keys = stirred.iter().map(|&(key, _, _)| key as u32).collect();
        Some(Kept { cuts, moved, keys, stirred: Casters::among(stirred.into_iter(), &toon.twin, now, light) })
    }

    /// The cut of triangle `t` (corners `corners`), if it is what it was. `seen` is any list, taken over.
    pub(crate) fn cut(&self, t: usize, corners: [usize; 3], points: &[f64], seen: &mut Vec<u32>) -> Option<&Cut> {
        if self.moved.as_ref().is_some_and(|moved| corners.iter().any(|&v| moved[v])) {
            return None;
        }
        let cut = self.cuts.faces[t].as_ref().filter(|cut| !matches!(cut, Cut::Clipped))?;
        self.stirred.as_ref().is_none_or(|stirred| stirred.on(t, corners, points, seen).is_empty()).then_some(cut)
    }

    /// The faces to copy from the last build (`mesh`), when the mesh is posed as it was then (`posed`) and only what others cast on it
    /// changed, with the cuts on its edges that hold. `None` when too much of it would be made again to be worth it, or the points of
    /// faces made again since they were last all made have come to weigh on it.
    pub(crate) fn copying<'b>(&self, mesh: &'b MeshGeometry, posed: &Arc<Posed>, indices: &[u32], seen: &mut Vec<u32>) -> Option<(Copying<'b>, EdgeCuts)> where 'a: 'b {
        let (laid, triangles) = (&self.cuts.laid, self.cuts.faces.len());
        if !Arc::ptr_eq(&self.cuts.posed, posed) || laid.starts.len() != triangles + 1 || mesh.depth.len() > laid.whole + laid.whole / 2 {
            return None;
        }
        let points = posed.view();
        let again: Vec<bool> = (0..triangles).map(|t| self.cuts.faces[t].is_some() && self.cut(t, std::array::from_fn(|k| indices[t * 3 + k] as usize), points, seen).is_none()).collect();
        (again.iter().filter(|&&again| again).count() * 2 < triangles).then(|| (Copying { mesh, cuts: self.cuts, again, next: 0 }, laid.edges.after(&self.keys)))
    }

    /// How many points the mesh had when its faces were last all made.
    pub(crate) fn whole(&self) -> usize {
        self.cuts.laid.whole
    }

    /// The mesh's own casting triangles in their grid, when none of its points moved.
    pub(crate) fn own(&self) -> Option<Option<Arc<Casters>>> {
        self.cuts.own.clone().filter(|_| self.moved.is_none())
    }
}

/// The shadows that may fall on a mesh: its own triangles' and other models', each in a grid made when it is first asked
/// for, as often no face needs it.
pub(crate) struct Falling<'a> {
    toon: &'a ToonPlan,
    indices: &'a [u32],
    points: &'a [f64],
    light: [f64; 3],
    foreign: &'a [Foreign],
    kept: Option<Option<Arc<Casters>>>,
    own: std::cell::OnceCell<Option<Arc<Casters>>>,
    others: std::cell::OnceCell<Option<Casters>>,
}

impl<'a> Falling<'a> {
    /// `None` when no shadow can fall on the mesh. `kept` is its own grid from the last build, when that still holds.
    pub(crate) fn of(toon: &'a ToonPlan, indices: &'a [u32], points: &'a [f64], light: [f64; 3], foreign: &'a [Foreign], kept: Option<Option<Arc<Casters>>>) -> Option<Falling<'a>> {
        let own = || Self::own_of(toon, indices, points);
        let others = Self::others_of(foreign, indices);
        let any = match &kept {
            Some(Some(_)) => true,
            Some(None) => Casters::any(others, points, light),
            None => Casters::any(own().chain(others), points, light),
        };
        any.then(|| Falling { toon, indices, points, light, foreign, kept, own: Default::default(), others: Default::default() })
    }

    fn own_of(toon: &'a ToonPlan, indices: &'a [u32], points: &'a [f64]) -> impl Iterator<Item = Caster> + 'a {
        (0..toon.casts.len()).filter(|&t| toon.casts[t]).map(move |t| {
            let corners: [usize; 3] = std::array::from_fn(|k| indices[t * 3 + k] as usize);
            (t, corners, corners.map(|v| [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]]))
        })
    }

    fn others_of(foreign: &'a [Foreign], indices: &[u32]) -> impl Iterator<Item = Caster> + 'a {
        let triangles = indices.len() / 3;
        foreign.iter().map(move |&(i, p)| (triangles + i as usize, NO_CORNERS, p))
    }

    fn own(&self) -> Option<&Arc<Casters>> {
        self.own.get_or_init(|| match &self.kept {
            Some(kept) => kept.clone(),
            None => Casters::among(Self::own_of(self.toon, self.indices, self.points), &self.toon.twin, self.points, self.light).map(Arc::new),
        }).as_ref()
    }

    /// The shadows that fall on triangle `t` ([`Casters::on`]); one that covers it stands for them all.
    pub(crate) fn on(&self, t: usize, corners: [usize; 3], seen: &mut Vec<u32>) -> Vec<Print> {
        let others = self.others.get_or_init(|| Casters::among(Self::others_of(self.foreign, self.indices), &self.toon.twin, self.points, self.light));
        let mut out = others.as_ref().map(|others| others.on(t, corners, self.points, seen)).unwrap_or_default();
        if out.len() == 1 && out[0].covers_face() {
            return out;
        }
        let own = self.own().map(|own| own.on(t, corners, self.points, seen)).unwrap_or_default();
        if out.is_empty() || (own.len() == 1 && own[0].covers_face()) {
            return own;
        }
        out.extend(own);
        out
    }

    /// What to keep for the next build.
    pub(crate) fn keep(self, posed: Arc<Posed>, faces: Vec<Option<Cut>>, laid: Laid) -> Cuts {
        let own = self.own.into_inner().or(self.kept);
        Cuts { posed, light: self.light, foreign: self.foreign.to_vec(), own, faces, laid: Laid { edges: laid.edges.settled(), ..laid } }
    }
}
