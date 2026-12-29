import {messageError} from './localized-error.mjs';

/** Handle detail is presentation metadata. The editor preference never becomes
 * a pose channel, changes a figure definition, or enters undo history. */
const details = new WeakMap();
export const rigControlIsDetail = segment => segment?._stykControl?.level === 'detail';
export const rigDetailsShown = editor => details.get(editor) === true;
export function setRigDetailsShown(editor, shown) { details.set(editor, Boolean(shown)); }

/** Face controls (a face rig's bones) are hidden per figure until its face badge
 * opens them; like details, this is presentation only and never a pose channel. */
const faces = new WeakMap(), NONE = new Set();
export const rigControlIsFace = segment => segment?._stykControl?.level === 'face';
export const rigFaceShownUids = editor => faces.get(editor) ?? NONE;
export const rigFaceShown = (editor, uid) => rigFaceShownUids(editor).has(uid);
export function setRigFaceShown(editor, uid, shown) {
  const next = new Set(rigFaceShownUids(editor));
  if (shown) next.add(uid); else next.delete(uid);
  faces.set(editor, next);
}

export function validateControlMetadata(segment) {
  const control = segment._stykControl;
  if (control === undefined) return;
  if (!control || typeof control !== 'object' || Array.isArray(control) ||
      Object.keys(control).some(key => key !== 'level') || !['detail', 'face'].includes(control.level))
    throw messageError(new Error(''), 'errors.rigConstraints.invalidRigBehavior', {});
}

/** Whether a joint is one of a held prop's grip (StykNowdz, prop-grip.mjs). */
export const isGripJoint = segment => Boolean(segment?._stykGrip);

/** How long joint `i` is in a pose, and whether the choice it is (`_stykPoseChoice`) is the one shown. */
export const gripLength = (figure, object, i) => object.len_flag ? Number(object.lengths?.[i]) : Number(figure.segments[i].length);
export const gripPlaceShown = (figure, object, i) => { const c = figure.segments[i]._stykPoseChoice; return !c || Math.abs(gripLength(figure, object, i) - c.shown) < 1e-5; };

/** What a joint's own handle on the stage is for: false for a place's bone that has a `hold` to turn instead, and for
 * the joints of a prop's grip while the hand does not hold it. */
export function gripHandleShown(figure, object, index) {
  const s = figure?.segments[index], own = s?._stykGrip ?? s?._stykAttachment;
  if (!own) return true;
  if (own.part && own.part !== 'hold') return false;
  const same = x => x && x.prop === own.prop && x.place === own.place;
  if (!s._stykGrip) return !figure.segments.some(x => x._stykGrip?.part === 'hold' && same(x._stykGrip));
  const place = figure.segments.findIndex(x => same(x._stykAttachment));
  return place >= 0 && gripPlaceShown(figure, object, place);
}
