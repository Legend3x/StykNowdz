import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCameraMotion} from '../src/camera-motion.mjs';
import {ownedEditorSync, ownedEditorFor} from './support/owned-editor.mjs';
import {ownerReferences} from './support/owner-references.mjs';
import {packMotionLanes} from '../src/camera-motion-timeline.mjs';
import {motionRowSize,motionLaneBox,sheetRowLayout} from '../src/timeline-rows.mjs';
import {cameraMatrix} from '../src/renderer-geometry.mjs';
import {validateAnimationDocument} from '../src/animation-channels.mjs';
import {pivotDocument} from './support/engine-export.mjs';
const refs=ownerReferences(import.meta.url);
const near=(a,b,tolerance=.002)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
function fixture(){const e=ownedEditorFor({demo:false,layerTimeline:true});e.addFigure();return e;}
/** The same document (built by a plain editor, once: its reference) with the engine owning the editor: baking the camera's motion is a command of the engine session. */
function ownedFixture(take){return ownedEditorSync({demo:false},JSON.parse(take('fixture')),{recorded:false}).editor;}
function at(e,tick){e.seek(tick);return e.evaluatedFrame;}
/** The camera the engine shoots the frame at `tick` with: the authored camera, follow travel, then the presets' impulses. */
function shot(e,tick){e.seek(tick);return e._shown.shot()??e.evaluatedFrame.camera;}
/** How far a layer's parallax shifts its figures when the camera travels as `camera` (the authored camera, with no follow clip in
 * these documents): (1 - depth) × the travel beyond the impulse a bake kept in it, from the layer's reference point. */
function depthShift(e,camera,layer=e.activeLayerId){
  const p=e.getLayer(layer).parallax,impulse=camera?._parallaxMotionOffset??{x:0,y:0};
  return {x:(1-p.x)*((camera?.x??0)-impulse.x-p.reference.x),y:(1-p.y)*((camera?.y??0)-impulse.y-p.reference.y)};
}
/** What the shot looks like at every tick: its camera, and the shift it gives the active layer. */
const shots=e=>Array.from({length:e.totalTicks},(_,tick)=>{const camera=shot(e,tick);return {camera,depth:depthShift(e,e.evaluatedFrame.camera)};});
const sameShots=(a,b)=>a.forEach((s,t)=>{for(const k of ['x','y','scale','angle_rad'])near(s.camera?.[k]??(k==='scale'?1:0),b[t].camera?.[k]??(k==='scale'?1:0));near(s.depth.x,b[t].depth.x);near(s.depth.y,b[t].depth.y);});
const shotAt=shot;
/** What a Pivot export stores per frame once the camera's motion and the layers' parallax are baked into it (the engine's export). */
const stored=e=>pivotDocument(e).keyframes.map(f=>({camera:{x:f.camera?.x??0,y:f.camera?.y??0,scale:f.camera?.scale??1,angle_rad:f.camera?.angle_rad??0},roots:f.objects.map(o=>[o.root_x,o.root_y])}));
function sameStored(actual,expected){
  assert.equal(actual.length,expected.length);
  actual.forEach((frame,i)=>{for(const k of ['x','y','scale','angle_rad'])near(frame.camera[k],expected[i].camera[k]);frame.roots.forEach((root,j)=>{near(root[0],expected[i].roots[j][0]);near(root[1],expected[i].roots[j][1]);});});
}
test('motions that never play together share a timeline lane; overlapping ones stack',()=>{
  const clip=(id,start,duration)=>({id,start,duration}),lanes=clips=>packMotionLanes(clips).map(lane=>lane.map(c=>c.id));
  assert.deepEqual(lanes([]),[]);
  assert.deepEqual(lanes(Array.from({length:10},(_,i)=>clip(`m${i}`,i*20,12))),[['m0','m1','m2','m3','m4','m5','m6','m7','m8','m9']]);
  // A clip may start on the frame the one before it ends; clips come in start order whatever their saved order.
  assert.deepEqual(lanes([clip('late',12,4),clip('early',0,12),clip('long',6,40),clip('third',10,3)]),[['early','late'],['long'],['third']]);
});
test('the Motion row is a content row for one lane and grows a 14px sub-lane per overlapping motion',()=>{
  assert.equal(motionRowSize(1),32);assert.equal(motionRowSize(1,{row:28}),28);assert.equal(motionRowSize(3),50);assert.equal(motionRowSize(2,{touch:true}),60);
  // Sub-lanes split the row between 4px margins with a 2px gap; one lane keeps today's inset pill.
  assert.deepEqual(motionLaneBox(100,50,0,3),{top:104,height:12});assert.deepEqual(motionLaneBox(100,50,2,3),{top:132,height:12});
  assert.deepEqual(motionLaneBox(0,32,0,1),{top:5,height:22});assert.deepEqual(motionLaneBox(0,48,0,1),{top:8,height:32});
  const layout=sheetRowLayout([{kind:'camera'},{kind:'motion',laneCount:3},{kind:'scene'},{kind:'layer'}],{viewport:400});
  assert.equal(layout.size(1),50);assert.equal(layout.top(2),74);assert.equal(layout.at(30),1);assert.equal(layout.pinned,true);
});
test('seeded motion seeks identically, overlaps add, and boundaries return neutral',()=>{
  const e=fixture(),id=e.addCameraMotion('shake',{start:10,duration:48}),clip=e.getCameraMotions().find(c=>c.id===id);validateCameraMotion({version:1,clips:[clip]});
  const sample=(c,tick)=>e._shown.cameraSamples(c,[tick]);
  const a=sample(clip,24);for(const t of [57,10,35,13,0])sample(clip,t);assert.deepEqual(sample(clip,24),a);
  assert.deepEqual(sample(clip,58),[0,0,0,1]);
  assert.notDeepEqual(a,sample({...clip,params:{...clip.params,seed:4}},24));
  // Two clips add: their offsets and rolls sum and their zooms multiply, and the shot is the authored camera moved by that through its
  // final scale. Each clip's own part is the engine's sample of it alone.
  const second=e.addCameraMotion('shake',{start:10,duration:48});
  e.setCameraMotion(second,{params:{seed:clip.params.seed}});
  const [dx,dy,roll,zoom]=e.getCameraMotions().map(c=>sample(c,24)).reduce((sum,part)=>[sum[0]+part[0],sum[1]+part[1],sum[2]+part[2],sum[3]*part[3]],[0,0,0,1]);
  const camera=shot(e,24),authored=e.evaluatedFrame.camera,base=authored?.is_default?{}:authored??{};
  const scale=(base.scale??1)/zoom,angle=(base.angle_rad??0)+roll;
  assert.ok(Math.abs(dx)>.01);
  near(camera.x,(base.x??0)+scale*(Math.cos(angle)*dx-Math.sin(angle)*dy),1e-9);near(camera.y,(base.y??0)+scale*(Math.sin(angle)*dx+Math.cos(angle)*dy),1e-9);
  near(camera.scale,scale,1e-9);near(camera.angle_rad,angle,1e-9);
});
test('motion rejects invalid input atomically and only retains camera metadata in history',()=>{
  const e=fixture(),objects=e.report.keyframes.map(f=>f.objects),before=e.serialize(),history=e._undo.length;
  const id=e.addCameraMotion('impact',{start:5,duration:12});assert.equal(e._undo.length,history+1);assert.ok(e.totalTicks>=17);assert.ok(e._undo.at(-1).bytes<12000);
  assert.deepEqual(e.report.keyframes.map(f=>f.objects),objects);
  const state=e.report._styk.cameraMotion;assert.throws(()=>e.setCameraMotion(id,{params:{zoom:-1}}));assert.equal(e.report._styk.cameraMotion,state);
  e.undo();assert.deepEqual(e.serialize(),before);e.redo();assert.equal(e.getCameraMotions()[0].id,id);
});
test('motion changes output camera but never authored pose; hidden camera bypasses it',()=>{
  const e=fixture();e.addCameraMotion('impact',{start:0,duration:12});const f=at(e,0),base={...f.camera},seen={...f,camera:shot(e,0)},matrix=cameraMatrix({report:e.report,frame:seen});
  assert.notDeepEqual(matrix,[1,0,0,1,0,0]);assert.deepEqual(f.camera,base);
  e.setLayerVisible('camera',false);assert.deepEqual(cameraMatrix({report:e.report,frame:seen}),[1,0,0,1,0,0]);
});
test('parallax reference holds composition, disabled camera bypasses depth, and joins inherit root response',()=>{
  // The shift a layer's parallax gives its figures is baked into the Pivot export (the engine's), where it reads as their roots moving.
  const e=fixture(),uid=e.selectedUid,layer=e.activeLayerId,rootX=id=>pivotDocument(e).keyframes[0].objects.find(o=>o.unique_id===id).root_x;
  const authored=rootX(uid);
  e.setCameraValues({x:50});e.setLayerParallax(layer,{enabled:true,x:.25});
  near(rootX(uid),authored);
  e.setCameraValues({x:150});near(rootX(uid),authored+75);
  // A figure on another layer that answers the camera more strongly moves by its own response...
  const other=e.createLayer('Other');e.setLayerParallax(other.id,{enabled:true,x:2,y:2,reference:{x:0,y:0}});
  e.selectSheetLayer(other.id);e.addFigure();const child=e.selectedUid;
  near(rootX(child),authored-150);
  // ...until it is joined to the first: a joined figure moves with the layer of the figure at the root of its chain.
  e.joinFigure(uid,0);near(rootX(child),authored+75);near(rootX(uid),authored+75);
  // A hidden camera track bypasses depth everywhere.
  e.setLayerVisible('camera',false);near(rootX(child),authored);near(rootX(uid),authored);
});
import {distanceOf,responseOf,sliderOf,distanceAtSlider,distanceText,NEAREST,FARTHEST,SLIDER_MAX} from '../src/layer-distance.mjs';
test('a layer\'s Distance from camera is the inverse of its parallax response: twice as far moves half as much, the sky never',()=>{
  assert.equal(distanceOf(1),1,'Normal is on the stage');assert.equal(distanceOf(0),Infinity,'0% never moves: the sky');
  assert.equal(distanceOf(4),NEAREST,'the largest response is the nearest a layer gets');
  for(const [response,distance] of [[.15,'6.67'],[.45,'2.22'],[1,'1'],[1.4,'0.71'],[0,'∞']])assert.equal(distanceText(distanceOf(response)),distance,'the presets read as distances');
  assert.equal(responseOf(2),.5);assert.equal(responseOf(Infinity),0);assert.equal(responseOf(3),.333333,'six decimals');
  assert.equal(responseOf(.1),4,'no nearer than a quarter of the way');
  for(const bad of [0,-1,NaN])assert.throws(()=>responseOf(bad),RangeError);
  // Every stored response survives a trip through the distance it shows (to the six decimals stored).
  for(const response of [.05,.15,.333333,.45,1,1.4,2.5,4])near(responseOf(distanceOf(response)),response,1e-6);
  // The slider doubles the distance every 100 steps, from NEAREST to FARTHEST; the sky sits at its end.
  assert.deepEqual([sliderOf(NEAREST),sliderOf(1),sliderOf(FARTHEST),sliderOf(Infinity)],[0,200,SLIDER_MAX,SLIDER_MAX]);
  assert.deepEqual([distanceAtSlider(0),distanceAtSlider(200),distanceAtSlider(300),distanceAtSlider(SLIDER_MAX)],[NEAREST,1,2,FARTHEST]);
});
test('a layer twice as far as the stage moves half as much as the camera on screen, and one in the sky stays put',()=>{
  const e=fixture(),uid=e.selectedUid,layer=e.activeLayerId,rootX=()=>pivotDocument(e).keyframes[0].objects.find(o=>o.unique_id===uid).root_x;
  const authored=rootX();
  // The camera pans 100 to the right: a layer on the stage stays where it is in the world, so it moves 100 left on screen.
  for(const [distance,onScreen] of [[1,-100],[2,-50],[4,-25],[.5,-200],[Infinity,0]]){
    e.setLayerParallax(layer,{enabled:true,x:responseOf(distance),y:responseOf(distance),reference:{x:0,y:0}});e.setCameraValues({x:100});
    near(rootX()-authored-100,onScreen);e.setCameraValues({x:0});
  }
});
test('Dolly and Lens are kept on camera keys: a dolly zooms the view as Blender\'s camera moving in, harder through a wide lens',()=>{
  const e=fixture(),undo=e._undo.length,stage=Math.max(e.report.canvas_width,e.report.canvas_height)*50/36,matrix=()=>cameraMatrix({report:e.report,frame:e.evaluatedFrame});
  e.setCameraValues({x:40,scale:1.25});
  const plain=matrix();
  assert.equal(e.evaluatedFrame.camera._stykDolly,undefined,'a camera that has not moved stores no dolly');
  // Halfway to the stage through the 50 mm lens: the stage looks twice as big.
  e.setCameraValues({_stykDolly:stage/2});
  assert.equal(e.evaluatedFrame.camera._stykDolly,stage/2);
  near(matrix()[0],plain[0]*2,1e-6);near(matrix()[3],plain[3]*2,1e-6);
  // The camera's centre stays where it is on screen: the dolly zooms about it.
  const centre={x:e.report.canvas_width/2+40,y:e.report.canvas_height/2},on=m=>[m[0]*centre.x+m[2]*centre.y+m[4],m[1]*centre.x+m[3]*centre.y+m[5]];
  on(matrix()).forEach((v,i)=>near(v,on(plain)[i],1e-3));
  // A 100 mm lens stands twice as far away: the same dolly pushes in by 4/3. A 25 mm lens stands at half the distance.
  e.setCameraValues({_stykLens:100});near(matrix()[0],plain[0]*4/3,1e-6);
  e.setCameraValues({_stykLens:25,_stykDolly:stage/4});near(matrix()[0],plain[0]*2,1e-6);
  for(const bad of [.5,6000])assert.throws(()=>e.setCameraValues({_stykLens:bad}),/Lens/);
  assert.throws(()=>e.setCameraValues({_stykDolly:Infinity}),/finite|range/i);
  assert.equal(e.evaluatedFrame.camera._stykLens,25,'a refused value changes nothing');
  for(let i=0;i<4;i++)e.undo();
  assert.equal(e.evaluatedFrame.camera?._stykDolly,undefined);assert.equal(e._undo.length,undo);
});
test('camera keys tween the dolly as Blender\'s camera keys do, not the zoom it gives',()=>{
  // The clip only makes the animation long enough: the authored camera (the evaluated frame's) leaves it out.
  const e=fixture(),stage=Math.max(e.report.canvas_width,e.report.canvas_height)*50/36;e.addCameraMotion('handheld',{duration:40});
  for(const [tick,dolly] of [[0,0],[20,stage/2]]){e.sheetInsertKey(['camera'],tick);e.seek(tick);e.setCameraValues({_stykDolly:dolly});}
  e.sheetSetEasing(['camera'],0,20,{interpolation:'linear'});
  e.seek(10);near(e.evaluatedFrame.camera._stykDolly,stage/4,1e-6);
  // A quarter of the way to the stage makes it 4/3 as big, not the halfway point of 1× and 2×.
  near(cameraMatrix({report:e.report,frame:e.evaluatedFrame})[0],4/3,1e-6);
});
test('a camera that has only moved toward the stage is a camera: the stage zooms about its centre',()=>{
  const e=fixture(),stage=Math.max(e.report.canvas_width,e.report.canvas_height)*50/36;
  e.setCameraValues({_stykDolly:stage/3});
  const m=cameraMatrix({report:e.report,frame:e.evaluatedFrame});
  near(m[0],1.5,1e-6);assert.equal(e.evaluatedFrame.camera.is_default,false);
});
test('Pivot materialization bakes motion and parallax once without changing editable project',()=>{
  const e=fixture();e.setLayerParallax(e.activeLayerId,{enabled:true,x:.5});e.setCameraValues({x:60});e.addCameraMotion('impact',{start:0,duration:12});
  const before=e.serialize(),frame=at(e,0),out=pivotDocument(e.report);near(out.keyframes[0].objects[0].root_x,frame.objects[0].root_x+30);
  near(out.keyframes[0].camera.x,shot(e,0).x);assert.equal(out._styk.cameraMotion,undefined);assert.deepEqual(e.serialize(),before);
});
test('a Pivot export bakes the dolly: the camera\'s scale takes the push-in, and a nearer layer grows about the camera\'s centre',()=>{
  // Pivot has no dolly or lens, so the exported camera must look the same with its scale alone.
  const e=fixture(),uid=e.selectedUid,layer=e.activeLayerId,stage=Math.max(e.report.canvas_width,e.report.canvas_height)*50/36;
  const authored=at(e,0).objects.find(o=>o.unique_id===uid),exported=()=>pivotDocument(e.report).keyframes[0],figure=()=>exported().objects.find(o=>o.unique_id===uid);
  e.setCameraValues({x:40,scale:1.25,_stykDolly:stage/2});
  const view=cameraMatrix({report:e.report,frame:e.evaluatedFrame}),out=exported();
  near(out.camera.scale,1.25/2,1e-9);assert.equal(out.camera._stykDolly,undefined);assert.equal(out.camera._stykLens,undefined);
  cameraMatrix({report:e.report,frame:out}).forEach((v,i)=>near(v,view[i],1e-6));
  near(figure().root_x,authored.root_x);near(figure().scale??1,authored.scale??1);
  // A layer at 0.8 of the stage's distance (response 1.25), held still by its reference: halfway to the stage the camera
  // makes it 1 / (1 - 1.25 × 0.5) bigger, the view takes 2 of that, and the rest scales it about the camera's centre.
  e.setLayerParallax(layer,{enabled:true,x:1.25,y:1.25,reference:{x:40,y:0}});
  const k=1/(1-1.25*.5)/2,centre=[e.report.canvas_width/2+40,e.report.canvas_height/2];
  near(figure().root_x,centre[0]+(authored.root_x-centre[0])*k);near(figure().root_y,centre[1]+(authored.root_y-centre[1])*k);
  near(figure().scale,(authored.scale??1)*k);
  // Once the camera has passed a layer, its figures are gone from the shot.
  e.setLayerParallax(layer,{x:2,y:2});near(figure().scale,0);
});
test('Swing and Tilt are kept on camera keys: a swung camera keeps the stage framed, swings all the way round and tilts to straight down, no more',()=>{
  const e=fixture(),undo=e._undo.length,matrix=()=>cameraMatrix({report:e.report,frame:e.evaluatedFrame});
  const plain=matrix();
  assert.equal(e.evaluatedFrame.camera?._stykSwing,undefined,'an unswung camera stores no swing');
  e.setCameraValues({_stykSwing:20,_stykTilt:-10});
  assert.equal(e.evaluatedFrame.camera._stykSwing,20);assert.equal(e.evaluatedFrame.camera._stykTilt,-10);
  assert.equal(e.evaluatedFrame.camera.is_default,false,'a camera that has only swung is a camera');
  matrix().forEach((v,i)=>near(v,plain[i],1e-9));
  for(const bad of [361,-400])assert.throws(()=>e.setCameraValues({_stykSwing:bad}),/Swing/);
  assert.throws(()=>e.setCameraValues({_stykTilt:91}),/Swing/);
  assert.equal(e.evaluatedFrame.camera._stykSwing,20,'a refused value changes nothing');
  // Past the 45° older versions read: kept whole while the document is open (a file keeps 45° of it for them).
  e.setCameraValues({_stykSwing:120,_stykTilt:90});
  assert.equal(e.evaluatedFrame.camera._stykSwing,120);assert.equal(e.evaluatedFrame.camera._stykTilt,90);
  e.undo();e.undo();assert.equal(e.evaluatedFrame.camera?._stykSwing,undefined);assert.equal(e._undo.length,undo);
});
test('camera keys tween the swing',()=>{
  const e=fixture();e.addCameraMotion('handheld',{duration:40});
  for(const [tick,swing] of [[0,0],[20,30]]){e.sheetInsertKey(['camera'],tick);e.seek(tick);e.setCameraValues({_stykSwing:swing});}
  e.sheetSetEasing(['camera'],0,20,{interpolation:'linear'});
  e.seek(10);near(e.evaluatedFrame.camera._stykSwing,15,1e-6);
});
test('a Pivot export bakes the swing: the stage stays, a far layer slides the way the camera swings and a near one the other way',()=>{
  const e=fixture(),uid=e.selectedUid,layer=e.activeLayerId,stage=Math.max(e.report.canvas_width,e.report.canvas_height)*50/36;
  const authored=at(e,0).objects.find(o=>o.unique_id===uid),exported=()=>pivotDocument(e.report).keyframes[0],figure=()=>exported().objects.find(o=>o.unique_id===uid);
  const swing=20*Math.PI/180,share=Math.cos(swing),centre=[e.report.canvas_width/2,e.report.canvas_height/2];
  e.setCameraValues({_stykSwing:20});
  const out=exported();
  assert.equal(out.camera._stykSwing,undefined,'Pivot has no swing: it is baked into the layers');
  near(out.camera.x??0,0);near(out.camera.scale??1,1);
  // A figure on the stage stays where it was.
  near(figure().root_x,authored.root_x);near(figure().scale??1,authored.scale??1);
  // Twice as far as the stage (response 0.5): it slides right by half the swing's travel, then grows by 1 / (0.5 × cos + 0.5)
  // about the camera's centre.
  for(const response of [.5,2]){
    e.setLayerParallax(layer,{enabled:true,x:response,y:response,reference:{x:0,y:0}});
    const k=1/((1-response)*share+response),x=authored.root_x+(1-response)*stage*Math.sin(swing);
    near(figure().root_x,centre[0]+(x-centre[0])*k,1e-3);near(figure().scale,(authored.scale??1)*k,1e-6);
  }
});
refs.test('baking retains camera output and parallax at every output tick and undoes as one action',take=>{
  const e=ownedFixture(take),layer=e.activeLayerId;e.setLayerParallax(layer,{enabled:true,x:.3});e.setCameraValues({x:70});e.addCameraMotion('impact',{duration:12});e.addCameraMotion('wobble',{duration:24});
  const before=e.serialize(),history=e._undo.length,samples=shots(e),exported=stored(e);
  e.bakeCameraMotion();assert.equal(e._undo.length,history+1);assert.ok(e.getCameraMotions().every(c=>!c.enabled));
  sameShots(samples,shots(e));sameStored(stored(e),exported);
  e.undo();assert.deepEqual(e.serialize(),before);e.redo();validateAnimationDocument(e.report);
});
for(const interpolation of ['constant','linear','bezier','auto'])refs.test(`partial bake preserves all output ticks across ${interpolation} camera spans`,take=>{
  const e=ownedFixture(take);e.addCameraMotion('handheld',{duration:60});e.addCameraMotion('impact',{start:5,duration:30});
  e.setLayerParallax(e.activeLayerId,{enabled:true,x:.2});
  for(const [tick,x] of [[0,0],[20,100],[40,240]]){e.sheetInsertKey(['camera'],tick);e.seek(tick);e.setCameraValues({x});}
  e.sheetSetEasing(['camera'],0,40,{interpolation,...(interpolation==='bezier'?{bezier:[.3,0,.8,1]}:{})});
  const before=e.serialize(),expected=shots(e),exported=stored(e);e.bakeCameraMotion({start:8,end:14});validateAnimationDocument(e.report);
  sameShots(expected,shots(e));sameStored(stored(e),exported);
  e.bakeCameraMotion({start:45,end:49});sameShots(expected,shots(e));sameStored(stored(e),exported);
  e.undo();e.undo();assert.deepEqual(e.serialize(),before);
});
refs.test('camera and layer locks reject motion, baking and parallax changes atomically',take=>{
  const e=ownedFixture(take),id=e.addCameraMotion('shake');e.setLayerLocked('camera',true);e.setLayerLocked(e.activeLayerId,true);const before=e.serialize();
  assert.throws(()=>e.setCameraMotion(id,{enabled:false}),/Unlock/);assert.throws(()=>e.addCameraMotion('impact'),/Unlock/);
  assert.throws(()=>e.setLayerParallax(e.activeLayerId,{enabled:true}),/Unlock/);assert.throws(()=>e.bakeCameraMotion(),/Unlock/);assert.deepEqual(e.serialize(),before);
});

test('slow motion is added as a clip, moves no camera, and a bake leaves it',()=>{
  const e=fixture();e.addFigure();
  const id=e.addCameraMotion('slowmo',{start:2,duration:12}),clip=()=>e.getCameraMotions().find(c=>c.id===id);
  validateCameraMotion({version:1,clips:[clip()]});
  assert.deepEqual(clip().params,{speed:.25,ease:.5});
  assert.deepEqual(e._shown.cameraSamples(clip(),[2,8,13]),[0,0,0,1,0,0,0,1,0,0,0,1]);
  e.setCameraMotion(id,{params:{speed:.1}});assert.equal(clip().params.speed,.1);
  assert.throws(()=>e.setCameraMotion(id,{params:{speed:0}}));assert.throws(()=>e.setCameraMotion(id,{params:{moveX:3}}));
  assert.equal(e.bakeCameraMotion({}),false,'there is no move to bake');
  const shake=e.addCameraMotion('shake',{start:0,duration:6});
  assert.equal(e.bakeCameraMotion({}),true);
  assert.equal(clip().enabled,true);assert.equal(clip().mutedRanges,undefined);
  assert.equal(e.getCameraMotions().find(c=>c.id===shake).enabled,false);
});
