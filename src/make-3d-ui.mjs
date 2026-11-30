// The figure menu's Make 3D, Make free 3D joint and Make whole group 3D (StykNowdz, docs/PSEUDO-3D-PLAN.md). The
// commands are the engine session's (styk-edit/src/make_3d.rs); the editor's reads (src/editor-make-3d.mjs) say when
// each is offered. app.mjs makes one with what it needs of the app and calls it.
import {t as interfaceText} from './localization.mjs';
import {messageTuple} from './localization-bindings.mjs';

/** `app`: {editor, builderMode (getter), selection, isHidden, isLocked, prompt, status, fail, pause, finishCurrentEdit}. */
export function createMake3D(app) {
  const {selection, isHidden, isLocked, prompt, status, fail, pause, finishCurrentEdit} = app;
  const editor = () => app.editor, building = () => Boolean(app.builderMode?.active);
  const isFigure3D = () => Boolean(editor().figure?.segments.some(s => s._stykRig?.spatial));
  const usable = () => !building() && Boolean(editor().object) && !isHidden(editor().selectedUid);
  const canMakeFigure3D = () => usable() && !isLocked(editor().selectedUid) && editor().canMakeFigure3D();
  const canMakeFree3DJoint = () => usable() && !isLocked(editor().selectedUid) && editor().canMakeFree3DJoint();
  const canMakeGroup3D = () => usable() && editor().canMakeGroup3D();
  function isInJoinedGroup() {
    const frame = editor().frame, object = editor().object;
    return Boolean(object && (object.join || frame?.objects.some(o => o.join?.target_unique_id === object.unique_id)));
  }
  const row = (action, key, disabled) => messageTuple([action, "depth", interfaceText(key), "", disabled], {2: {key, params: {}}});

  /** The figure menu's 3D items around `modelItems` (Edit model…). */
  function menuItems(modelItems = []) {
    const one = selection().size === 1 && !editor().figure?._styk?.movieclip;
    return [
      ...(one ? [isFigure3D() ? row("make-free-3d-joint", "app.makeFree3DJoint", !canMakeFree3DJoint()) : row("make-3d", "app.make3D", !canMakeFigure3D())] : []),
      ...modelItems,
      ...(selection().size >= 1 && !isFigure3D() && isInJoinedGroup() ? [row("make-group-3d", "app.makeGroup3D", !canMakeGroup3D())] : []),
    ];
  }

  function makeFigure3D() {
    if (building() || isHidden(editor().selectedUid)) return;
    pause(); finishCurrentEdit();
    try {
      const result = editor().makeFigure3D();
      status({messageKey: result?.ikRemoved ? "app.figureMade3DIkOff" : "app.figureMade3D", messageParams: {}});
    } catch (error) { fail(error); }
  }
  function makeFree3DJoint() {
    if (building() || isHidden(editor().selectedUid)) return;
    pause(); finishCurrentEdit();
    try { editor().makeFree3DJoint(); status({messageKey: "app.jointMadeFree3D", messageParams: {}}); } catch (error) { fail(error); }
  }
  /** Asks for an optional side-view frame (a turnaround), then makes the whole joined group 3D. */
  async function makeGroup3D() {
    if (building() || isHidden(editor().selectedUid)) return;
    const count = editor().report.keyframes.length;
    const text = await prompt({title: interfaceText("app.makeGroup3DTitle"), titleKey: "app.makeGroup3DTitle",
      label: interfaceText("app.sideViewFrameOptional"), labelKey: "app.sideViewFrameOptional",
      placeholder: interfaceText("app.sideViewFramePlaceholder"), placeholderKey: "app.sideViewFramePlaceholder",
      validate: value => { const v = value.trim(); return !v || (/^\d+$/.test(v) && +v >= 1 && +v <= count) ? null : interfaceText("errors.spatialConvert.enterAFrameNumberFrom1ToCount", {count}); }});
    if (text === null) return;
    pause(); finishCurrentEdit();
    const side = text.trim() ? Number(text.trim()) - 1 : null;
    let result;
    try { result = editor().makeGroup3D({sideFrame: side}); } catch (error) { fail(error); return; }
    status(side === null ? {messageKey: "app.groupMade3D", messageParams: {count: result.pieces}}
      : {messageKey: "app.groupMade3DFromSideView", messageParams: {count: result.pieces, matched: result.matched}});
  }

  return {menuItems, actions: {"make-3d": makeFigure3D, "make-free-3d-joint": makeFree3DJoint, "make-group-3d": makeGroup3D}};
}
