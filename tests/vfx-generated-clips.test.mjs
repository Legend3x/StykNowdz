import test from 'node:test';
import assert from 'node:assert/strict';
import {newOwnedEditor} from './support/owned-editor.mjs';
import {emptyDocument,createObject,createFrame} from '../src/demo.mjs';
import {validateVfxOwner,createVfx,activeVfx,vfxProperty,validateVfxValue} from '../src/vfx.mjs';
import {validateVfxClips} from '../src/vfx-clips.mjs';
import {VFX_PRESETS,presetAvailable} from '../src/vfx-presets.mjs';
import {VFX_REGISTRY,effectAvailable,isGeneratorType} from '../src/vfx-registry.mjs';
import {filterVfxClips} from '../src/vfx-clip-inspector.mjs';
import {clipActive,clipTail} from '../src/vfx-clip-views.mjs';
import english from '../src/locales/en.mjs';
import {addPower,parsePowerKey,powerSections} from '../src/vfx-power-catalogue.mjs';
import {clipsOf,hasSource,sourceChoices,sourceOf} from '../src/vfx-clip-parts.mjs';

/** Figure 1 walks right 40px per 20-frame key; figure 2 stands still. */
function fixture(){
 const report=emptyDocument(),fig=report.figure_types[0];
 report.keyframes=[0,1,2,3,4,5,6,7].map(i=>createFrame([createObject(fig,1,120+i*40,300),createObject(fig,2,520,300)],20));
 return newOwnedEditor({demo:false,layerTimeline:true}).load(report);
}

test('generators are timeline-only and never reach filter executors',()=>{
 for(const type of ['particles','aura','beam','explosion','smoke','lightning','fire','smear','whip'])assert.equal(isGeneratorType(type),true);
 assert.throws(()=>validateVfxOwner({_stykVfx:{figure:[createVfx('explosion','fx')]}}),/effects timeline/);
 assert.deepEqual(activeVfx([createVfx('explosion','a'),createVfx('glow','b')]).map(e=>e.type),['glow']);
 const e=fixture();e.addVfxClip({kind:'figure',uid:1},'aura',{start:0,duration:20});e.addVfxClip({kind:'figure',uid:1},'glow',{start:0,duration:20});
 validateVfxClips(structuredClone(e.report._styk.vfxClips));
});

test('particles outlive their clip: the engine says for how long and the inspector keeps listing the clip',()=>{
 const e=fixture(),id=e.addVfxClip({kind:'figure',uid:2},'explosion',{start:0,duration:10}),clip=()=>e.getVfxClips()[0];
 const tail=clipTail(e,clip());assert.ok(tail>30,`an explosion's particles last (${tail})`);
 e.seek(5);assert.equal(clipActive(e,clip()),true);
 e.seek(15);assert.equal(clipActive(e,clip()),false,'the clip itself has ended');
 assert.deepEqual(filterVfxClips(e,[clip()],{tick:15}).map(c=>c.id),[id],'its particles are still showing');
 assert.deepEqual(filterVfxClips(e,[clip()],{tick:10+tail+1}).map(c=>c.id),[],'once they are gone the clip is not listed at the playhead');
 // A filter ends with its clip, and a clip with no end has no tail.
 const glow=e.addVfxClip({kind:'figure',uid:2},'glow',{start:0,duration:10}),filter=e.getVfxClips().find(c=>c.id===glow);
 assert.equal(clipTail(e,filter),0);assert.deepEqual(filterVfxClips(e,[filter],{tick:15}).map(c=>c.id),[]);
 const always=e.addVfxClip({kind:'figure',uid:2},'explosion',{duration:null});assert.equal(clipTail(e,e.getVfxClips().find(c=>c.id===always)),0);
});

test('a figure that owns connected effects is measured with the figures attached to it',()=>{
 const e=fixture();e.select(1);e.addVfxClip({kind:'figure',uid:1},'glow',{start:0,duration:20,includeAttached:true});
 e.seek(5);assert.deepEqual(e._shown.vfxGroup(1),[1],'a lone figure is its own group');
 assert.equal(e._shown.vfxGroup(2),null,'a figure with no effects owns none');
 e.seek(25);assert.equal(e._shown.vfxGroup(1),null,'past the clip nothing is connected');
});

test('new generated effects start at the playhead with their own seed and undo as one step',()=>{
 const e=fixture();e.seek(17);const n=e._undo.length;
 const a=e.addVfxClip({kind:'figure',uid:1},'explosion'),b=e.addVfxClip({kind:'figure',uid:1},'explosion'),[ca,cb]=e.getVfxClips();
 assert.deepEqual([ca.start,ca.duration],[17,36]);assert.notEqual(ca.effects[0].params.seed,cb.effects[0].params.seed);
 const smoke=e.addVfxClip({kind:'scene'},'smoke');assert.deepEqual([e.getVfxClips().find(c=>c.id===smoke).start,e.getVfxClips().find(c=>c.id===smoke).duration],[17,72]);
 // A preset with a generated effect is offered only where that effect can go: an aura's on figures, weather on the scene.
 assert.ok(Object.values(VFX_PRESETS).every(p=>!p.effects.some(([type])=>isGeneratorType(type))||[false,true].some(scene=>presetAvailable(p,scene,effectAvailable))));assert.equal(presetAvailable(VFX_PRESETS['Golden hour'],true,effectAvailable),true);
 assert.equal(effectAvailable('aura',true),false);assert.equal(effectAvailable('fire',true),false);assert.equal(effectAvailable('explosion',true),true);
 assert.deepEqual(['smear','whip'].map(type=>[effectAvailable(type,false),effectAvailable(type,true)]),[[true,false],[false,true]],'a smear is a figure\'s, a whip pan the camera\'s');
 assert.equal(e._undo.length,n+3);e.undo();e.undo();e.undo();assert.equal(e.getVfxClips().length,0);assert.ok(a&&b);
});

test('the Power tab adds an aura, a fire, a lightning or a smear in the style picked, with the colors it brings, as one undo step',()=>{
 const sections=powerSections(type=>effectAvailable(type,false)),keys=sections.flatMap(section=>section.items.map(item=>item.key));
 assert.deepEqual(sections.map(section=>section.id),['auras','fire','lightning','smears']);assert.deepEqual(powerSections(type=>effectAvailable(type,true)).map(section=>section.id),['lightning'],'an aura, a fire and a smear need a figure');
 // Every style of these effects has its card, once.
 assert.deepEqual([...keys].sort(),['aura','fire','lightning','smear'].flatMap(type=>VFX_REGISTRY[type].params.style.options.map((_,i)=>`${type}:style:${i}`)).sort());
 for(const item of sections.flatMap(section=>section.items))for(const words of [item.nameKey,item.aboutKey])assert.ok(Object.hasOwn(english,words),words);
 const e=fixture();e.seek(12);
 for(const key of keys){
  const {type,style}=parsePowerKey(key),n=e._undo.length;let id;e.movieclipBatch('Add effects',()=>{id=addPower(e,{kind:'figure',uid:1},key);});
  const clip=e.getVfxClips().find(c=>c.id===id),params=clip.effects[0].params;
  // A smear shows wherever its figure is fast, so it is on all along; a teleport is laid about the frame at the playhead.
  const along=type==='smear'&&style<5,about=type==='smear'?{5:2,6:6}[style]:undefined;
  assert.deepEqual([clip.effects[0].type,params.style,clip.start],[type,style,along?0:about??12],key);assert.ok(along?clip.duration==null:clip.duration>=24,key);
  for(const [name,value] of Object.entries(VFX_REGISTRY[type].params.style.applies[style]))assert.deepEqual(params[name],value,`${key} ${name}`);
  assert.equal(e._undo.length,n+1,key);e.undo();assert.equal(e.getVfxClips().length,0,key);
 }
 assert.equal(parsePowerKey('aura:style:99'),null);assert.equal(parsePowerKey('glow'),null);
});

test('an aura can come from one part of its figure and go back to all of it, each as one undo step',()=>{
 const e=fixture();e.select(1);
 const id=e.addVfxClip({kind:'figure',uid:1},'aura',{start:0,duration:40}),glow=e.addVfxClip({kind:'figure',uid:1},'glow',{start:0,duration:40});
 const clip=()=>e.getVfxClips().find(c=>c.id===id),segment=e.figure.segments.at(-1);
 assert.equal(hasSource(clip()),true);assert.equal(hasSource(e.getVfxClips().find(c=>c.id===glow)),false,'a filter changes how its target looks');
 // The node selected on the stage is offered, under its name or its number.
 e.selectedJoint=e.figure.segments.length-1;
 const choices=sourceChoices(e,clip());assert.deepEqual([choices[0].value,sourceOf(clip())],['all','all']);
 const part=choices.find(c=>c.value===String(segment.segment_id));assert.ok(part,'the selected node');
 const n=e._undo.length;e.setVfxClip(id,{target:part.target});
 assert.deepEqual(clip().target,{kind:'segment',uid:1,handleId:segment.segment_id,figureTypeId:e.object.figure_type_id});assert.equal(e._undo.length,n+1);
 validateVfxClips(structuredClone(e.report._styk.vfxClips));
 // The figure still lists it, beside its own effects.
 assert.deepEqual(clipsOf(e,{kind:'figure',uid:1}).map(c=>c.id).sort(),[id,glow].sort());assert.deepEqual(clipsOf(e,{kind:'figure',uid:2}),[]);
 e.undo();assert.deepEqual(clip().target,{kind:'figure',uid:1});e.redo();assert.equal(sourceOf(clip()),String(segment.segment_id));
 // Another figure, or the scene, is not a part of this one.
 for(const target of [{kind:'figure',uid:2},{kind:'scene'},{kind:'segment',uid:1,handleId:0}])assert.throws(()=>e.setVfxClip(id,{target}));
 e.setVfxClip(id,{target:choices[0].target});assert.deepEqual(clip().target,{kind:'figure',uid:1});
});

test('style choices suggest valid values for every option',()=>{
 for(const [type,definition] of Object.entries(VFX_REGISTRY))for(const [param,d] of Object.entries(definition.params)){
  if(!d.applies)continue;
  assert.equal(d.applies.length,d.options.length,`${type}.${param} suggests values for each option`);
  for(const values of d.applies)for(const [key,value] of Object.entries(values))validateVfxValue(vfxProperty(type,'x',key),value);
 }
});
