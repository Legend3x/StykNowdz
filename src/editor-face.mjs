// The editor's reads of a figure's 2D face (StykNowdz, docs/FACE-RIG.md). Its commands, setFaceValues, blinkFace and
// resetFace, are the engine session's (styk-edit/src/face.rs); the values it reads are the frame on show's, which the
// engine tweens (styk-eval/src/face.rs).
import {drawingsOf, featureValue} from './face-rig.mjs';
import {canSpeak, spokenAt, spokenMouth, withMouth} from './lip-sync.mjs';

/** The face the selected (or given) object's figure carries, or null. */
function faceOf(editor, object = editor.object) {
  const figure = object && editor.report.figure_types.find(f => f.figure_type_id === object.figure_type_id);
  return figure?._styk?.spatialMesh?.face ?? null;
}

export const editorFaceMethods = {
  /** The selected figure's face definition, or null. */
  get face() { return faceOf(this); },
  /** The face values shown now (tweened, the mouth as spoken), every feature spelled out. */
  faceValues(object = this.evaluatedFrame?.objects.find(o => o.unique_id === this.selectedUid)) {
    const face = faceOf(this, object); if (!face) return null;
    const values = Object.fromEntries(face.features.map(f => [f.id, featureValue(face, f, object?._stykFace?.[f.id])]));
    const spoken = spokenMouth(this.report, face, object.unique_id, this.tick);
    if (spoken) values[spoken.feature] = {...values[spoken.feature], s: spoken.state};
    return values;
  },
  /** Whether the selected figure's mouth is a voice clip's at the playhead. */
  get speaking() { return Boolean(this.face && spokenAt(this.report, this.selectedUid, this.tick)); },
  /** Gives the sound heard at the playhead the mouth state `index` of `feature` instead; false when nothing is said there. */
  setSpokenMouth(feature, index) {
    const said = feature.kind === 'mouth' && spokenAt(this.report, this.selectedUid, this.tick), state = said && drawingsOf(this.face, feature).states[index];
    return Boolean(state) && this.setLipSync(said.clip.id, withMouth(said.clip.lipSync, said.index, state.name));
  },
  /** The figures at the playhead whose face has a mouth, to speak a voice clip: [{uid, name, ready}], `ready` with an open
   * mouth painted. Figures of one name are told apart by their number. */
  get speakers() {
    const found = [];
    for (const object of this.evaluatedFrame?.objects ?? []) {
      const face = faceOf(this, object); if (!face?.features.some(f => f.kind === 'mouth')) continue;
      const name = this.report.figure_types.find(f => f.figure_type_id === object.figure_type_id)?.name || `Figure ${object.unique_id}`;
      found.push({uid: object.unique_id, name, ready: canSpeak(face)});
    }
    return found.map(s => found.some(other => other !== s && other.name === s.name) ? {...s, name: `${s.name} (${s.uid})`} : s);
  },
};
