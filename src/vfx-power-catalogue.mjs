/**
 * The Power tab of the effects catalogue (docs/VFX-DESIGN.md): auras, fire, lightning and smears, one card a style, so a person picks
 * the look itself instead of an effect and then its style. A choice adds that effect in that style, with what the style
 * brings with it (its colours, the registry's `applies`), at the playhead, as one undo step.
 */
import {VFX_REGISTRY} from './vfx-registry.mjs';
import {effectMessages} from './vfx-localization.mjs';
import {catalogueKey} from './vfx-presentation.mjs';

/** The tab's groups: an effect type and its styles in the order a person reaches for them, with how long each lasts when
 * it is not the engine's own length for the type, and how long before the playhead it starts. */
const GROUPS = Object.freeze([
  {id: 'auras', type: 'aura', styles: [8, 9, 10, 0, 7, 1, 2, 3, 4, 5, 6]},
  {id: 'fire', type: 'fire', styles: [0, 1, 2], frames: {2: 48}},
  {id: 'lightning', type: 'lightning', styles: [0, 1, 2], frames: {1: 72, 2: 72}},
  // A smear shows by itself wherever its figure is fast, so it is on all along; a teleport is about the frame the figure lands on.
  {id: 'smears', type: 'smear', styles: [0, 1, 2, 3, 4, 5, 6], frames: {5: 24, 6: 44}, leads: {5: 10, 6: 6}},
]);

/** A card's key: the effect type and the style, as a style's preview is keyed. */
const powerKey = (type, style) => `${type}:style:${style}`;
export function parsePowerKey(key) {
  const [type, param, index] = String(key).split(':'), style = Number(index), d = VFX_REGISTRY[type]?.params.style;
  return param === 'style' && d?.options[style] !== undefined ? {type, style} : null;
}
export const powerNameKey = (type, style) => effectMessages[type].params.style.optionKeys[style];
/** One line on what a style looks like, named after its option. */
export const powerAboutKey = (type, style) => `vfxPanel.aboutStyle.${type}.${powerNameKey(type, style).split('.').at(-1)}`;

/** The tab's groups with what `available(type)` allows, as the catalogue lists its items. */
export function powerSections(available) {
  return GROUPS.filter(group => available(group.type)).map(({id, type, styles}) => ({id, stills: true, items: styles.map(style => ({
    key: powerKey(type, style), type, nameKey: powerNameKey(type, style), aboutKey: powerAboutKey(type, style), icon: VFX_REGISTRY[type].icon, category: VFX_REGISTRY[type].category,
    searchKeys: [powerNameKey(type, style), catalogueKey(id), effectMessages[type].nameKey], count: 1, preview: true,
  }))}));
}

/** Adds the effect of card `key` to `target`; returns its clip. */
export function addPower(editor, target, key, options = {}) {
  const {type, style} = parsePowerKey(key), {frames, leads} = GROUPS.find(group => group.type === type) ?? {}, duration = frames?.[style];
  const id = editor.addVfxClip(target, type, duration ? {...options, start: Math.max(0, Math.floor(editor.tick) - (leads?.[style] ?? 0)), duration} : options);
  const effect = editor.getVfxClips().find(clip => clip.id === id).effects[0];
  editor.setVfxClipParameters(id, effect.id, {style, ...(VFX_REGISTRY[type].params.style.applies?.[style] ?? {})});
  return id;
}
