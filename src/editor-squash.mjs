// The editor's reads of squash and stretch for 3D figures (StykNowdz, docs/SQUASH-STRETCH.md). The commands, setSquash,
// resetSquash and setPartSquash, are the engine session's (styk-edit/src/squash.rs), and the engine draws the squash
// (styk-eval/src/squash.rs).
import {spatialBone} from './rig-spatial.mjs';

export const SQUASH_MIN = .2, SQUASH_MAX = 5;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A stored value cleaned, or null for none (rest, or nothing valid): the engine's `squash::read`. */
export function readSquash(value) {
  if (!value || typeof value !== 'object') return null;
  const amount = Number.isFinite(value.amount) ? clamp(value.amount, SQUASH_MIN, SQUASH_MAX) : 1;
  const angle = Number.isFinite(value.angle) ? clamp(value.angle, -180, 180) : 0;
  const from = Number.isFinite(value.from) ? clamp(value.from, 0, 1) : 0;
  if (Math.abs(amount - 1) < 1e-6) return null;
  return {amount, ...(angle ? {angle} : {}), ...(from ? {from} : {})};
}
/** What the panel shows: the amount, direction and where from, rest when none. */
export const squashValues = object => ({amount: 1, angle: 0, from: 0, ...readSquash(object?._stykSquash)});

export const editorSquashMethods = {
  /** The selected figure's whole-figure squash ({amount, angle, from}), or null for a figure without 3D bones. */
  getSquash() { return this.object && this.figure?.segments.some(spatialBone) ? squashValues(this.object) : null; },
  /** The selected part's stretch (its length against the figure's), or null when it can't stretch. */
  getPartSquash() {
    const f = this.figure, i = this.selectedJoint, s = f?.segments[i];
    if (!this.object || !spatialBone(s) || !(s.length > 1e-9)) return null;
    return {amount: (this.object.len_flag ? this.object.lengths[i] : s.length) / s.length, name: s.name};
  },
};
