import test from 'node:test';
import assert from 'node:assert/strict';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {emptyDocument,createFrame,createObject} from '../src/demo.mjs';
import {sceneAt} from './support/engine-geometry.mjs';
import {movieclipAsset} from '../src/movieclips.mjs';

function fixture({frames=80,neighbors=1,duration=1}={}){
  const document=emptyDocument(),figure=document.figure_types[0];
  document.keyframes=Array.from({length:frames},(_,i)=>createFrame([
    createObject(figure,1,100+Math.sin(i)*20,200),
    ...Array.from({length:neighbors},(_,n)=>createObject(figure,n+2,300+n*40,200+i,{unrelatedPayload:'outside-capture'.repeat(200)})),
  ],duration));
  return ownedEditorFor({demo:false,layerTimeline:true}, document);
}
// The scene the engine draws at a whole tick, movieclip contents included (engine-geometry.mjs).
const shapes=(source,tick)=>sceneAt(source,tick).drawables.map(d=>({type:d.type,rgb:d.rgb,alpha:d.alpha,points:d.points.map(p=>[p.x,p.y])}));
function close(actual,expected){
  assert.equal(actual.length,expected.length);
  actual.forEach((a,i)=>{
    const b=expected[i];assert.equal(a.type,b.type);assert.deepEqual(a.rgb,b.rgb);assert.equal(a.alpha,b.alpha);assert.equal(a.points.length,b.points.length);
    a.points.forEach((p,j)=>p.forEach((n,k)=>assert.ok(Math.abs(n-b.points[j][k])<1e-5,`${i}/${j}/${k}: ${n} != ${b.points[j][k]}`)));
  });
}

test('conversion boundaries preserve eased poses, stacking, reopen and exact undo',()=>{
  const e=fixture({frames:4,neighbors:2,duration:10});
  e.sheetSetEasing(['layer-1'],0,39,{interpolation:'bezier',bezier:[.15,.8,.6,.2]});
  e.seek(10);e.select(2);e.moveSelection(-35,12);
  const before=e.serialize(),samples=Array.from({length:e.totalTicks},(_,tick)=>shapes(e,tick));
  e.seek(3);e._selectIds([1,2]);e.createMovieclip({start:3,end:24});
  for(let tick=0;tick<samples.length;tick++)close(shapes(e,tick),samples[tick]);
  const reopened=ownedEditorFor({demo:false,layerTimeline:true},e.serialize());
  for(let tick=0;tick<samples.length;tick++)close(shapes(reopened,tick),samples[tick]);
  e.undo();assert.deepEqual(e.serialize(),before);
  e.redo();for(const tick of [0,2,3,12,23,24,30])close(shapes(e,tick),samples[tick]);
});

test('a locked replacement layer rejects creation without publishing a partial definition',()=>{
  const e=fixture();e.select(1);e.setLayerLocked('layer-1',true);
  const before=e.serialize(),history=e._undo.length;
  assert.throws(()=>e.createMovieclip({start:3,end:17}),/Unlock/);
  assert.deepEqual(e.serialize(),before);assert.equal(e._undo.length,history);
});

test('capture and convert keep joins on the right figure when unselected figures come first',()=>{
  // An unrelated figure (1) before a joined pair (3 hangs from 2), and another
  // joined pair (5 from 4) after it. Capturing 2 leaves 1 out of the clip; the
  // clip's joins must still point at the figure they hung from (not one slot
  // on, which joined figures to themselves and made the project unopenable).
  const document=emptyDocument(),figure=document.figure_types[0],join=(slot,uid)=>({join:{target_object_slot:slot,target_unique_id:uid,target_handle_id:0}});
  document.keyframes=[createFrame([createObject(figure,1,60,200),createObject(figure,2,200,200),createObject(figure,3,0,0,join(1,2)),createObject(figure,4,400,200),createObject(figure,5,0,0,join(3,4))],1)];
  const e=ownedEditorFor({demo:false,layerTimeline:true},document);
  e.seek(0);e.select(2);e.createMovieclip({start:0,end:1});
  const clip=e.report.figure_types.find(f=>movieclipAsset(f)),frame=movieclipAsset(clip).document.keyframes[0];
  const uidAt=slot=>frame.objects[slot]?.unique_id,joined=frame.objects.filter(o=>o.join).map(o=>[o.unique_id,uidAt(o.join.target_object_slot),o.join.target_unique_id]);
  assert.deepEqual(frame.objects.map(o=>o.unique_id),[2,3]);
  assert.deepEqual(joined,[[3,2,2]]);
  // The figures left on the stage keep their joins too.
  const stage=e.report.keyframes[0].objects,five=stage.find(o=>o.unique_id===5);
  assert.equal(stage[five.join.target_object_slot].unique_id,4);
  assert.equal(five.join.target_unique_id,4);
});
