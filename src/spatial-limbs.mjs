/** The arms and legs IK can drive on a 3D figure (StykNowdz), read as the engine reads them
 * (styk-edit ik_settings.rs `limb_handles`, behind `setSpatialLimbsIK` and `setSpatialLimbsStretch`): each 3D bone whose child 3D bone is named for a
 * hand, wrist, foot or ankle, that is named for none of them itself (finger and toe bones are left out) and hangs from
 * another 3D bone, as a forearm under an upper arm or a shin under a thigh. The IK controller is keyed by that bone. */
const END = /hand|wrist|foot|ankle/i;
const isBone = s => Boolean(s?._stykRig?.spatial?.origin);

/** The indices of `figure`'s limb bones (forearms and shins). */
export function limbHandles(figure) {
  const segments = figure?.segments ?? [], bones = segments.filter(isBone);
  const ids = new Set(bones.map(s => s.segment_id));
  return segments.flatMap((s, i) => isBone(s) && !END.test(s.name ?? '') && ids.has(s._stykRig.spatial.parent)
    && bones.some(child => child._stykRig.spatial.parent === s.segment_id && END.test(child.name ?? '')) ? [i] : []);
}

/** The limbs of the figure `object` poses whose IK is off: what Use IK on arms and legs would switch on. */
export function limbsWithoutIK(figure, object) {
  return limbHandles(figure).filter(i => !object?._stykIK?.[figure.segments[i].segment_id]?.enabled);
}

/** Whether every limb of the figure `object` poses stretches (IK with Stretch on): Stretchy arms and legs is on. */
export function limbsStretchy(figure, object) {
  const limbs = limbHandles(figure), ik = i => object?._stykIK?.[figure.segments[i].segment_id];
  return limbs.length > 0 && limbs.every(i => ik(i)?.enabled === true && ik(i)?.allowStretch === true);
}
