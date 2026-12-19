/**
 * The scene's wind on the stage (docs/BLENDER-LITE.md "Wind"): a fan in the stage's lower right corner, like Blender's
 * Wind field, with an arrow that points the way it blows and grows with its strength. With nothing selected, drag the
 * arrow's tip to aim the wind and set how strong it is (one undo step, `updateProject`); with a figure selected the
 * fan only shows, faintly, while there is wind. It is drawn over the stage, never into an export.
 */
import {canvasFont} from './ui/font-loading.mjs';

/** Screen pixels: the fan's size, the arrow's length with no wind and at full strength (it stays in the corner). */
const RING = 13, BASE = 16, REACH = 54, MOST = 60, PER = (REACH - BASE) / MOST;

/** The fan's middle in the overlay's own pixels. */
export function windCentre(canvas) {
  const width = canvas.clientWidth || canvas.width || 0, height = canvas.clientHeight || canvas.height || 0;
  return {x: width - 84, y: height - 96};
}

/** Where the arrow's tip is for `wind` ({strength, angle in degrees}) from `centre`. */
export function windTip(centre, wind) {
  const strength = Math.max(0, Math.min(MOST, Number(wind?.strength) || 0)), angle = (Number(wind?.angle) || 0) * Math.PI / 180;
  const length = BASE + strength * PER;
  return {x: centre.x + Math.cos(angle) * length, y: centre.y + Math.sin(angle) * length};
}

/** The wind a tip dragged to `point` sets: its strength by how far, its direction by which way (whole numbers). */
export function windAt(centre, point, gust = 0) {
  const dx = point.x - centre.x, dy = point.y - centre.y, length = Math.hypot(dx, dy);
  const strength = Math.max(0, Math.min(MOST, Math.round((length - BASE) / PER)));
  return {strength, angle: Math.round(Math.atan2(dy, dx) * 180 / Math.PI), gust};
}

/** A direction in degrees as the fan reads it, −180 to 180 (200° is −160°). */
function degrees(angle) { const a = ((Math.round(Number(angle) || 0) % 360) + 540) % 360 - 180; return a === -180 ? 180 : a; }

/** The words under the fan: how strong, which way, how gusty. */
export function windLabel(wind) {
  const gust = Number(wind?.gust) || 0;
  return `Wind · ${Number(wind?.strength) || 0} · ${degrees(wind?.angle)}°${gust ? ` · gusts ${gust}%` : ''}`;
}

export class WindGizmo {
  constructor({canvas, editor, getOptions, onChange, onError}) {
    Object.assign(this, {canvas, editor, getOptions, onChange, onError});
    this.drag = null; this.hover = false; this.abort = new AbortController();
    for (const [type, handler] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'cancel'], ['lostpointercapture', 'cancel']])
      canvas.addEventListener(type, e => { try { this[handler](e); } catch (error) { this.cancel(); onError(error); } }, {capture: true, signal: this.abort.signal});
  }
  get active() { return Boolean(this.drag); }
  /** Whether the fan can be dragged now: nothing selected, not playing. */
  editable() { const options = this.getOptions(); return !options.playing && this.editor.selectedUid == null; }
  wind() { return this.drag?.wind ?? this.editor.report?._stykWind ?? null; }
  point(event) { const r = this.canvas.getBoundingClientRect(); return {x: event.clientX - r.left, y: event.clientY - r.top}; }
  near(point) {
    const centre = windCentre(this.canvas), tip = windTip(centre, this.wind());
    return Math.hypot(point.x - tip.x, point.y - tip.y) <= 12 || Math.hypot(point.x - centre.x, point.y - centre.y) <= RING + 4;
  }
  down(event) {
    if (event.button !== 0 || !this.editable() || !this.near(this.point(event))) return;
    event.preventDefault(); event.stopImmediatePropagation();
    this.canvas.setPointerCapture?.(event.pointerId);
    this.drag = {id: event.pointerId, wind: {...(this.editor.report._stykWind ?? {strength: 0, angle: 0, gust: 0})}};
    this.onChange();
  }
  move(event) {
    if (this.drag) {
      if (event.pointerId !== this.drag.id) return;
      event.preventDefault(); event.stopImmediatePropagation();
      this.drag.wind = windAt(windCentre(this.canvas), this.point(event), this.drag.wind.gust ?? 0);
      this.onChange();
      return;
    }
    const hover = this.editable() && this.near(this.point(event));
    // Over the fan, the stage's own hover (which sets its cursor) waits; elsewhere it carries on as before.
    if (hover) { event.stopImmediatePropagation(); this.canvas.style.cursor = 'grab'; }
    else if (this.hover) this.canvas.style.cursor = '';
    if (hover !== this.hover) { this.hover = hover; this.onChange(); }
  }
  up(event) {
    if (!this.drag || event.pointerId !== this.drag.id) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const wind = this.drag.wind; this.drag = null;
    this.editor.updateProject({_stykWind: wind}, {label: 'Wind'});
    this.onChange();
  }
  cancel() { if (!this.drag) return; this.drag = null; this.onChange(); }
  draw(context) {
    const options = this.getOptions(), wind = this.wind(), strength = Number(wind?.strength) || 0, editable = this.editable();
    if (options.playing || options.exporting || (!editable && !(strength > 0))) return;
    const centre = windCentre(this.canvas), tip = windTip(centre, wind), accent = '#2fbf71', grip = this.drag || this.hover;
    context.save();
    // Faint until it blows or is reached for, so an empty scene is not cluttered.
    context.globalAlpha = !editable ? .45 : strength > 0 || grip ? 1 : .5;
    context.lineCap = 'round'; context.lineJoin = 'round';
    // While reached for, the dial shows how far the arrow can go: its edge is full strength.
    if (editable && grip) {
      context.save(); context.setLineDash([2, 4]); context.strokeStyle = accent; context.globalAlpha *= .5; context.lineWidth = 1;
      context.beginPath(); context.arc(centre.x, centre.y, REACH, 0, Math.PI * 2); context.stroke(); context.restore();
    }
    // The fan: two rings across the way it blows, as Blender draws its Wind field.
    const angle = (Number(wind?.angle) || 0) * Math.PI / 180;
    for (const [r, alpha] of [[RING, 1], [RING * .6, .6]]) {
      context.save(); context.translate(centre.x, centre.y); context.rotate(angle);
      context.strokeStyle = 'rgba(255,255,255,.85)'; context.lineWidth = 4;
      context.beginPath(); context.ellipse(0, 0, r * .35, r, 0, 0, Math.PI * 2); context.stroke();
      context.globalAlpha *= alpha; context.strokeStyle = accent; context.lineWidth = 1.8;
      context.beginPath(); context.ellipse(0, 0, r * .35, r, 0, 0, Math.PI * 2); context.stroke();
      context.restore();
    }
    if (strength > 0 || this.drag) {
      const head = 8, back = Math.atan2(tip.y - centre.y, tip.x - centre.x);
      for (const [color, width] of [['rgba(255,255,255,.85)', 5], [accent, 2.2]]) {
        context.strokeStyle = color; context.lineWidth = width;
        context.beginPath(); context.moveTo(centre.x, centre.y); context.lineTo(tip.x, tip.y);
        context.moveTo(tip.x - head * Math.cos(back - .5), tip.y - head * Math.sin(back - .5)); context.lineTo(tip.x, tip.y);
        context.lineTo(tip.x - head * Math.cos(back + .5), tip.y - head * Math.sin(back + .5)); context.stroke();
      }
    }
    if (editable) {
      context.fillStyle = grip ? accent : '#fff'; context.strokeStyle = accent; context.lineWidth = 1.8;
      context.beginPath(); context.arc(tip.x, tip.y, 6, 0, Math.PI * 2); context.fill(); context.stroke();
    }
    if (grip || (editable && strength > 0)) {
      const label = strength > 0 || this.drag ? windLabel(wind) : 'Wind · drag the dot to blow';
      context.font = canvasFont('11px');
      const canvasWidth = this.canvas.clientWidth || this.canvas.width || Infinity, width = context.measureText(label).width + 14;
      const x = Math.max(4, Math.min(centre.x - width / 2, canvasWidth - width - 4)), y = centre.y + REACH + 8;
      context.globalAlpha = editable ? .92 : .45;
      context.fillStyle = '#172b42'; context.beginPath(); context.roundRect(x, y, width, 20, 5); context.fill();
      context.fillStyle = '#fff'; context.fillText(label, x + 7, y + 14);
    }
    context.restore();
  }
}
