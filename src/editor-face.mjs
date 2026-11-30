// The editor's reads of a figure's 2D face (StykNowdz, docs/FACE-RIG.md). Its commands, setFaceValues, blinkFace and
// resetFace, are the engine session's (styk-edit/src/face.rs); the values it reads are the frame on show's, which the
// engine tweens (styk-eval/src/face.rs).
import {featureValue} from './face-rig.mjs';

/** The face the selected (or given) object's figure carries, or null. */
function faceOf(editor, object = editor.object) {
  const figure = object && editor.report.figure_types.find(f => f.figure_type_id === object.figure_type_id);
  return figure?._styk?.spatialMesh?.face ?? null;
}

export const editorFaceMethods = {
  /** The selected figure's face definition, or null. */
  get face() { return faceOf(this); },
  /** The face values shown now (tweened), every feature spelled out. */
  faceValues(object = this.evaluatedFrame?.objects.find(o => o.unique_id === this.selectedUid)) {
    const face = faceOf(this, object); if (!face) return null;
    return Object.fromEntries(face.features.map(f => [f.id, featureValue(face, f, object?._stykFace?.[f.id])]));
  },
};
