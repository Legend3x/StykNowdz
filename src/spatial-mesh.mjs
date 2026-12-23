import {messageError} from './localized-error.mjs';
/** Figure-level indexed skinned meshes. Vertices, triangles and colours are
 * immutable definition data bound to the figure's own spatial bones. They never
 * become joints, fills or per-frame pose channels: the engine poses them into
 * typed arrays consumed by one depth-tested draw. See docs/SPATIAL-MESHES.md. */
import {spatialBone} from './rig-spatial.mjs';

export const MESH_LIMITS=Object.freeze({vertices:200000,triangles:400000,colors:1024,groups:1024});
// The last thirteen are StykNowdz's (3D Nowdz models): shading, textures, a 2D face, the skinning method, glowing marks,
// billowing surfaces, puffs, cloth, swaying bones and ink lines.
const KEYS=new Set(['positions','bones','weights','indices','colors','materials','basis','z','views','viewVertices','viewPoints','groups',
  'toon','normals','textures','uvs','textureIndex','face','skinning','glow','billow','puffs','cloth','hair','ink']);
export const MESH_TEXTURES=32,MESH_TEXTURE_SIDE=4096;
/** At most this many glowing marks: each texture on the faces and as a 2D face drawing (styk-eval glow.rs GLOW_MARKS). */
export const MESH_GLOW_MARKS=2*MESH_TEXTURES;
const TEXTURE_URL=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const spatialMeshOf=figure=>figure?._styk?.spatialMesh;

export function validateSpatialMesh(figure){
  const m=spatialMeshOf(figure);if(m===undefined)return;
  const fail=(key,params)=>{throw messageError(new Error(''),key,params);};
  if(!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).some(k=>!KEYS.has(k)))fail("errors.spatialMesh.invalid3dMesh", {});
  const {positions,bones,weights,indices,colors,materials,basis}=m;
  if(!Array.isArray(positions)||positions.length<9||positions.length%3)fail("errors.spatialMesh.a3dMeshNeedsXyzPositionsForAt", {});
  const count=positions.length/3;
  if(count>MESH_LIMITS.vertices)fail("errors.spatialMesh.a3dMeshCanHaveUpToVertices", {vertices: MESH_LIMITS.vertices});
  for(const v of positions)if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e6)fail("errors.spatialMesh.failure3dMeshPositionsMustBeFinite", {});
  if(!Array.isArray(bones)||bones.length!==count*4||!Array.isArray(weights)||weights.length!==count*4)fail("errors.spatialMesh.each3dMeshVertexNeedsFourBoneAnd", {});
  const ids=new Map(figure.segments.map((s,i)=>[s.segment_id,i])),checked=new Set();
  for(let v=0;v<count;v++){
    let sum=0;
    for(let k=0;k<4;k++){
      const bone=bones[v*4+k],weight=weights[v*4+k];
      if(!Number.isInteger(bone)||bone<0||bone>65535||typeof weight!=='number'||!Number.isFinite(weight)||weight<0||weight>1)fail("errors.spatialMesh.failure3dMeshBindingsNeedBoneIdsAndWeights", {});
      if((bone===0)!==(weight===0)||(k===0&&bone===0))fail("errors.spatialMesh.bindEvery3dMeshVertexToAtLeast", {});
      if(!bone)continue;
      for(let j=0;j<k;j++)if(bones[v*4+j]===bone)fail("errors.spatialMesh.a3dMeshVertexCannotBindOneBone", {});
      if(!checked.has(bone)){if(!spatialBone(figure.segments[ids.get(bone)]))fail("errors.spatialMesh.failure3dMeshVerticesMustBindArticulatedSpatialJoints", {});checked.add(bone);}
      sum+=weight;
    }
    if(Math.abs(sum-1)>1e-6)fail("errors.spatialMesh.failure3dMeshVertexWeightsMustAddUpTo", {});
  }
  if(!Array.isArray(indices)||!indices.length||indices.length%3)fail("errors.spatialMesh.a3dMeshNeedsTriangleIndices", {});
  const triangles=indices.length/3;
  if(triangles>MESH_LIMITS.triangles)fail("errors.spatialMesh.a3dMeshCanHaveUpToTriangles", {triangles: MESH_LIMITS.triangles});
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    for(const n of [a,b,c])if(!Number.isInteger(n)||n<0||n>=count)fail("errors.spatialMesh.failure3dMeshTrianglesMustReferenceExistingVertices", {});
    if(a===b||b===c||a===c)fail("errors.spatialMesh.failure3dMeshTrianglesNeedThreeDifferentVertices", {});
  }
  if(!Array.isArray(colors)||!colors.length||colors.length>MESH_LIMITS.colors||colors.some(c=>!Array.isArray(c)||c.length!==3||c.some(v=>!Number.isInteger(v)||v<0||v>255)))
    fail("errors.spatialMesh.a3dMeshNeeds1RgbColours", {colors: MESH_LIMITS.colors});
  if(!Array.isArray(materials)||materials.length!==triangles||materials.some(i=>!Number.isInteger(i)||i<0||i>=colors.length))fail("errors.spatialMesh.each3dMeshTriangleNeedsAColour", {});
  if(!Array.isArray(basis)||basis.length!==3||basis.some(id=>!Number.isInteger(id)||(id!==0&&!ids.has(id)))||basis[1]===0||basis[2]===0||basis[1]===basis[2])
    fail("errors.spatialMesh.a3dMeshNeedsItsOriginXAnd", {});
  if(m.z!==undefined&&(typeof m.z!=='number'||!Number.isFinite(m.z)||Math.abs(m.z)>1e6))fail("errors.spatialMesh.failure3dMeshDepthOrderMustBeFinite", {});
  if(m.views!==undefined||m.viewVertices!==undefined||m.viewPoints!==undefined){
    const {views,viewVertices,viewPoints}=m;
    if(![4,8].includes(views)||!Array.isArray(viewVertices)||!viewVertices.length||!Array.isArray(viewPoints)||viewPoints.length!==viewVertices.length*views*3)
      fail("errors.spatialMesh.viewCorrectedMeshVerticesNeedFourOrEight", {});
    let previous=-1;
    for(const v of viewVertices){
      if(!Number.isInteger(v)||v<=previous||v>=count)fail("errors.spatialMesh.viewCorrectedVerticesMustBeListedOnceIn", {});
      if(weights[v*4]!==1)fail("errors.spatialMesh.viewCorrectedMeshVerticesMustFollowOneBone", {});
      previous=v;
    }
    for(const n of viewPoints)if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>1e6)fail("errors.spatialMesh.failure3dMeshViewPositionsMustBeFinite", {});
  }
  if(m.groups!==undefined){
    if(!Array.isArray(m.groups)||m.groups.length>MESH_LIMITS.groups)fail("errors.spatialMesh.invalid3dMeshParts", {});
    let end=0;
    for(const g of m.groups){
      if(!g||typeof g!=='object'||Object.keys(g).some(k=>!['name','start','count'].includes(k))||typeof g.name!=='string'||g.name.length>256||
        !Number.isInteger(g.start)||!Number.isInteger(g.count)||g.count<1||g.start<end||g.start+g.count>triangles)fail("errors.spatialMesh.failure3dMeshPartsNeedNamesAndOrderedTriangle", {});
      end=g.start+g.count;
    }
  }
  validateNowdzMesh(m,count,triangles,fail,figure);
}

/** The fields 3D Nowdz adds to a mesh (StykNowdz), checked as the engine checks them (styk-edit load/figure.rs). */
function validateNowdzMesh(m,count,triangles,fail,figure){
  // Dual-quaternion skinning unless the mesh says 'linear'.
  if(m.skinning!==undefined&&m.skinning!=='linear')fail("errors.spatialMesh.invalid3dMesh", {});
  // Billowing surfaces (styk-eval billow.rs): per vertex its churn, lump size and speed.
  if(m.billow!==undefined&&(!Array.isArray(m.billow)||m.billow.length!==count*3||m.billow.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e5)))fail("errors.spatialMesh.invalid3dMeshBillow", {});
  // Puffs (styk-eval puffs.rs): seven whole numbers a part (from, count, blob start, blobs, vertices a blob, size, many).
  if(m.puffs!==undefined){const p=m.puffs,whole=v=>Number.isInteger(v)&&v>=0;
   if(!Array.isArray(p)||p.length%7||p.length>7*64)fail("errors.spatialMesh.invalid3dMeshPuffs", {});
   for(let i=0;i<p.length;i+=7){const[from,n,start,blobs,per,size]=p.slice(i,i+7);
    if(![from,n,start,blobs,per].every(whole)||n<1||per<4||from+n>count||start+blobs*per>count||!Number.isFinite(size)||size<=0)fail("errors.spatialMesh.invalid3dMeshPuffs", {});}}
  // Cloth (styk-eval cloth.rs): its kind, vertices and pins, outline points that follow them and the bones it stays out of.
  if(m.cloth!==undefined){const c=m.cloth,whole=(v,below)=>Number.isInteger(v)&&v>=0&&v<below,ids=new Set(figure.segments.map(s=>s.segment_id));
   const ok=c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).every(k=>['kind','vertices','pinned','follow','colliders'].includes(k))&&[0,1,2].includes(c.kind)
    &&Array.isArray(c.vertices)&&c.vertices.length>0&&c.vertices.length<=count&&c.vertices.every(v=>whole(v,count))
    &&Array.isArray(c.pinned)&&c.pinned.length===c.vertices.length&&c.pinned.every(p=>p===0||p===1)
    &&(c.follow===undefined||Array.isArray(c.follow)&&c.follow.length%2===0&&c.follow.every((v,i)=>whole(v,i%2?c.vertices.length:count)))
    &&(c.colliders===undefined||Array.isArray(c.colliders)&&c.colliders.length%2===0&&c.colliders.every((v,i)=>i%2?Number.isFinite(v)&&v>0&&v<1e5:ids.has(v)));
   if(!ok)fail("errors.spatialMesh.invalid3dMeshCloth", {});}
  // Hair that stays out of the body (styk-eval hair.rs): its bones, parents first, as (segment, parent segment or 0,
  // keeps out), and the body bones it stays out of (segment, thickness).
  if(m.hair!==undefined){const h=m.hair,ids=new Set(figure.segments.map(s=>s.segment_id)),seen=new Set();
   const ok=h&&typeof h==='object'&&!Array.isArray(h)&&Object.keys(h).every(k=>['bones','colliders'].includes(k))
    &&Array.isArray(h.bones)&&h.bones.length>0&&h.bones.length%3===0&&h.bones.length<=3*256
    &&h.bones.every((v,i)=>i%3===0?ids.has(v)&&!seen.has(v)&&seen.add(v):i%3===1?v===0||seen.has(v)&&v!==h.bones[i-1]:v===0||v===1)
    &&Array.isArray(h.colliders)&&h.colliders.length>0&&h.colliders.length%2===0&&h.colliders.length<=64
    &&h.colliders.every((v,i)=>i%2?Number.isFinite(v)&&v>0&&v<1e5:ids.has(v));
   if(!ok)fail("errors.spatialMesh.invalid3dMeshHair", {});}
  // Custom shading normals: xyz per vertex in figure space, all zero for vertices that use the smooth normal of their faces.
  if(m.normals!==undefined&&(!Array.isArray(m.normals)||m.normals.length!==count*3||m.normals.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1.01)))
    fail("errors.spatialMesh.invalid3dMeshNormals", {});
  // Toon (cel) shading: a view-space light, the lit/shadow cut-off, the shadow strength, parts drawn without shadows, and
  // the shadow colour picked (`shade`: what white looks like in shadow, three whole numbers 0..255) and the deep
  // shadow's cut-off (`deep`, at or below the shadow's) and the rim light's (`rim`, 0..1), the shine's (`shine`, -1..1)
  // on the `shiny` groups, a soft edge's width (`soft`, 0..1), each point's painted shadow (`paint`, -1..1), the groups
  // that cast shadows (`casts`), ink outline shells that take none (`shells`), a keyed light (`lightControl`: a joint of the figure, the model's turn and height) and
  // twin points (`twins`: [from, to, count] runs, the back of an open part's points standing for its front's).
  if(m.toon!==undefined){
    const t0=m.toon,groupList=g=>g===undefined||(Array.isArray(g)&&g.length<=MESH_LIMITS.groups&&g.every(i=>Number.isInteger(i)&&i>=0&&i<(m.groups?.length??0)));
    const within=(v,lo,hi)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi,lc=t0?.lightControl;
    const extras=t0&&typeof t0==='object'&&(t0.shine===undefined||within(t0.shine,-1,1))&&groupList(t0.shiny)&&groupList(t0.casts)&&groupList(t0.shells)&&
      (t0.soft===undefined||(within(t0.soft,0,1)&&t0.soft>0))&&(t0.paint===undefined||(Array.isArray(t0.paint)&&t0.paint.length===count&&t0.paint.every(v=>within(v,-1,1))))&&
      (t0.twins===undefined||(Array.isArray(t0.twins)&&t0.twins.length>0&&t0.twins.length%3===0&&t0.twins.length<=3*1024&&t0.twins.every(v=>Number.isInteger(v)&&v>=0)&&
        t0.twins.every((v,i)=>i%3!==2||(v>=1&&t0.twins[i-2]+v<=count&&t0.twins[i-1]+v<=count))))&&
      (lc===undefined||(lc&&typeof lc==='object'&&!Array.isArray(lc)&&Object.keys(lc).every(k=>['bone','turn','height'].includes(k))&&Number.isInteger(lc.bone)&&
        figure.segments?.some(s=>s.segment_id===lc.bone)&&within(lc.turn,-180,180)&&within(lc.height,-89,89)));
    const t=m.toon,ok=t&&typeof t==='object'&&!Array.isArray(t)&&extras&&Object.keys(t).every(k=>['light','threshold','strength','flat','shade','deep','rim','shine','shiny','soft','paint','casts','shells','lightControl','twins'].includes(k))&&
      (t.rim===undefined||(typeof t.rim==='number'&&Number.isFinite(t.rim)&&t.rim>=0&&t.rim<=1))&&
      (t.deep===undefined||(typeof t.deep==='number'&&Number.isFinite(t.deep)&&Math.abs(t.deep)<=1.5&&t.deep<=t.threshold))&&
      (t.shade===undefined||(Array.isArray(t.shade)&&t.shade.length===3&&t.shade.every(c=>Number.isInteger(c)&&c>=0&&c<=255)))&&
      Array.isArray(t.light)&&t.light.length===3&&t.light.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e3)&&Math.hypot(...t.light)>1e-9&&
      typeof t.threshold==='number'&&Number.isFinite(t.threshold)&&Math.abs(t.threshold)<=1.5&&typeof t.strength==='number'&&t.strength>=0&&t.strength<=1&&
      (t.flat===undefined||(Array.isArray(t.flat)&&t.flat.length<=MESH_LIMITS.groups&&t.flat.every(i=>Number.isInteger(i)&&i>=0&&i<(m.groups?.length??0))));
    if(!ok)fail("errors.spatialMesh.invalid3dMeshToon", {});
  }
  // Ink lines (Mark Ink Line): [a, b, colour, half width] per line, two different points, one of its colours, a width
  // over 0 and at most 100 figure units.
  if(m.ink!==undefined){
    const k=m.ink,point=v=>Number.isInteger(v)&&v>=0&&v<count;
    let ok=Array.isArray(k)&&k.length>0&&k.length%4===0&&k.length<=triangles*12;
    for(let i=0;ok&&i<k.length;i+=4)ok=point(k[i])&&point(k[i+1])&&k[i]!==k[i+1]&&Number.isInteger(k[i+2])&&k[i+2]>=0&&k[i+2]<m.colors.length&&typeof k[i+3]==='number'&&Number.isFinite(k[i+3])&&k[i+3]>0&&k[i+3]<=100;
    if(!ok)fail("errors.spatialMesh.invalid3dMeshInk", {});
  }
  // Textures: images, each triangle corner's UV (v up) and each triangle's image (-1 keeps its colour). All three or none.
  if(m.textures!==undefined||m.uvs!==undefined||m.textureIndex!==undefined){
    const {textures,uvs,textureIndex}=m;
    const ok=Array.isArray(textures)&&textures.length>=1&&textures.length<=MESH_TEXTURES&&
      textures.every(t=>t&&typeof t==='object'&&!Array.isArray(t)&&Object.keys(t).every(k=>['src','width','height','overlay'].includes(k))&&(t.overlay===undefined||t.overlay===true)&&typeof t.src==='string'&&TEXTURE_URL.test(t.src)&&
        Number.isInteger(t.width)&&Number.isInteger(t.height)&&t.width>=1&&t.height>=1&&t.width<=MESH_TEXTURE_SIDE&&t.height<=MESH_TEXTURE_SIDE)&&
      Array.isArray(uvs)&&uvs.length===triangles*6&&uvs.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e4)&&
      Array.isArray(textureIndex)&&textureIndex.length===triangles&&textureIndex.every(i=>Number.isInteger(i)&&i>=-1&&i<textures.length);
    if(!ok)fail("errors.spatialMesh.invalid3dMeshTextures", {});
  }
  // A 2D face (docs/FACE-RIG.md) draws on one of the textures; the rest of it is read by the face rig.
  if(m.face!==undefined&&!(m.face&&typeof m.face==='object'&&!Array.isArray(m.face)&&Number.isInteger(m.face.texture)&&m.face.texture>=0&&m.face.texture<(m.textures?.length??0)))
    fail("errors.spatialMesh.invalid3dMeshTextures", {});
  // Glowing marks (docs/BLENDER-LITE.md): a joint of the figure that sets the glow, and per texture slot or 2D face drawing
  // (`image`, the drawing's own picture) the marks' pictures.
  if(m.glow!==undefined){
    const g=m.glow,ids=new Set(figure.segments?.map(s=>s.segment_id)),picture=v=>v===undefined||(typeof v==='string'&&TEXTURE_URL.test(v));
    const ok=g&&typeof g==='object'&&!Array.isArray(g)&&Object.keys(g).every(k=>['control','marks'].includes(k))&&Number.isInteger(g.control)&&ids.has(g.control)&&
      Array.isArray(g.marks)&&g.marks.length>=1&&g.marks.length<=MESH_GLOW_MARKS&&g.marks.every(k=>k&&typeof k==='object'&&!Array.isArray(k)&&
        Object.keys(k).every(key=>['texture','image','src','core'].includes(key))&&
        (k.texture===undefined?typeof k.image==='string'&&TEXTURE_URL.test(k.image):k.image===undefined&&Number.isInteger(k.texture)&&k.texture>=0&&k.texture<(m.textures?.length??0))&&
        picture(k.src)&&picture(k.core));
    if(!ok)fail("errors.spatialMesh.invalid3dMeshTextures", {});
  }
}
