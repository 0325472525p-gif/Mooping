export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Face = { v: [number, number, number]; vt: [number, number, number] | null; material?: string; object?:string; group?:string; sourceRef?: {object:string;loops:[number,number,number]} };
export type Mesh = { name: string; positions: Vec3[]; uvs: Vec2[]; faces: Face[]; source: string; sourceName: string; sourceBinary?: string; sourceBlend?: string; assetType?: 'ydd'|'blend'; meshCount?: number; rigInfo?: {autoRepairAvailable?:boolean;bones:number;weightedVertices:number;totalVertices:number;unweightedVertices:number;sollumzReady:boolean;armature:string} };
export type Part = { id:string; name:string; faceIndices:number[] };

export function parseOBJ(source: string, sourceName = 'model.obj'): Mesh {
  const positions: Vec3[] = [], uvs: Vec2[] = [], faces: Face[] = [];
  let name = sourceName.replace(/\.obj$/i, ''), material = '', object = '', group = '';
  const index = (raw: string, length: number) => { const n = Number(raw); if (!Number.isInteger(n) || n === 0) throw new Error('Invalid OBJ index'); return n > 0 ? n - 1 : length + n; };
  for (const original of source.split(/\r?\n/)) {
    const line = original.trim(); if (!line || line.startsWith('#')) continue;
    const [op, ...args] = line.split(/\s+/);
    if (op === 'v' && args.length >= 3) positions.push([Number(args[0]),Number(args[1]),Number(args[2])]);
    else if (op === 'vt' && args.length >= 2) uvs.push([Number(args[0]),Number(args[1])]);
    else if (op === 'o' && args.length) { object = args.join(' '); name = object; }
    else if (op === 'g' && args.length) group = args.join(' ');
    else if (op === 'usemtl') material = args.join(' ');
    else if (op === 'f' && args.length >= 3) {
      const refs = args.map(a => { const p = a.split('/'); return {v:index(p[0],positions.length),vt:p[1] ? index(p[1],uvs.length) : -1}; });
      for (let i=1;i<refs.length-1;i++) {
        const tri=[refs[0],refs[i],refs[i+1]];
        if (tri.some(r=>r.v<0 || r.v>=positions.length || r.vt>=uvs.length)) throw new Error('OBJ face references missing vertices or UVs');
        faces.push({v:tri.map(r=>r.v) as Face['v'],vt:tri.every(r=>r.vt>=0)?tri.map(r=>r.vt) as NonNullable<Face['vt']>:null,material,object,group});
      }
    }
  }
  if (!positions.length || !faces.length || positions.some(p=>p.some(x=>!Number.isFinite(x)))) throw new Error('OBJ has no valid mesh');
  return {name,positions,uvs,faces,source,sourceName};
}

export function hasUV(mesh: Mesh) { return mesh.faces.every(f=>f.vt !== null); }

// Each face receives a nonoverlapping chart. This conservative unwrap preserves all geometry
// and face corners; it intentionally favors reliability over seam minimization.
export function generateUV(mesh: Mesh, margin = 0.02): Mesh {
  const next: Mesh = structuredClone(mesh); next.uvs=[];
  const cols=Math.ceil(Math.sqrt(next.faces.length)), rows=Math.ceil(next.faces.length/cols);
  const width=1/cols, height=1/rows;
  next.faces.forEach((face,i)=>{
    const p=face.v.map(v=>next.positions[v]);
    const edge=(a:Vec3,b:Vec3):Vec3=>[b[0]-a[0],b[1]-a[1],b[2]-a[2]];
    const a=edge(p[0],p[1]), b=edge(p[0],p[2]);
    const length=Math.hypot(...a)||1; const axis=a.map(x=>x/length) as Vec3;
    const normal:Vec3=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const nl=Math.hypot(...normal)||1; const n=normal.map(x=>x/nl) as Vec3;
    const tangent:Vec3=[n[1]*axis[2]-n[2]*axis[1],n[2]*axis[0]-n[0]*axis[2],n[0]*axis[1]-n[1]*axis[0]];
    const coords=p.map(q=>{const d=edge(p[0],q);return [d[0]*axis[0]+d[1]*axis[1]+d[2]*axis[2],d[0]*tangent[0]+d[1]*tangent[1]+d[2]*tangent[2]] as Vec2;});
    const minX=Math.min(...coords.map(c=>c[0])),maxX=Math.max(...coords.map(c=>c[0]));
    const minY=Math.min(...coords.map(c=>c[1])),maxY=Math.max(...coords.map(c=>c[1]));
    const cellX=i%cols,cellY=Math.floor(i/cols), pad=Math.min(margin,0.25);
    face.vt=coords.map(c=>{const u=(c[0]-minX)/(maxX-minX||1),v=(c[1]-minY)/(maxY-minY||1);return next.uvs.push([(cellX+pad+(1-2*pad)*u)*width,(cellY+pad+(1-2*pad)*v)*height])-1;}) as Face['vt'];
  });
  return next;
}

export function moveFacesUV(mesh:Mesh, faceIndices:number[], du:number,dv:number):Mesh {
  if(!faceIndices.length || (!du&&!dv))return mesh;
  const next:Mesh={...mesh,uvs:mesh.uvs.map(uv=>[...uv] as Vec2),faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))}, selected=new Set(faceIndices);
  const outside=new Set<number>();
  next.faces.forEach((face,i)=>{if(!selected.has(i)&&face.vt)face.vt.forEach(index=>outside.add(index))});
  const detached=new Map<number,number>(), moved=new Set<number>();
  for(const i of selected){
    const face=next.faces[i];if(!face?.vt)continue;
    face.vt=face.vt.map(index=>{
      if(!outside.has(index))return index;
      if(!detached.has(index))detached.set(index,next.uvs.push([...next.uvs[index]])-1);
      return detached.get(index)!;
    }) as Face['vt'];
    face.vt!.forEach(index=>moved.add(index));
  }
  for(const index of moved)next.uvs[index]=[next.uvs[index][0]+du,next.uvs[index][1]+dv];
  return next;
}
export function moveFaceUV(mesh:Mesh, faceIndex:number, du:number,dv:number):Mesh {
  return moveFacesUV(mesh,[faceIndex],du,dv);
}

export function facesInUVBox(mesh:Mesh, u1:number,v1:number,u2:number,v2:number):number[] {
  const loU=Math.min(u1,u2),hiU=Math.max(u1,u2),loV=Math.min(v1,v2),hiV=Math.max(v1,v2);
  const found:number[]=[];
  mesh.faces.forEach((face,i)=>{
    if(!face.vt)return;
    const points=face.vt.map(index=>mesh.uvs[index]);
    const minU=Math.min(...points.map(p=>p[0])),maxU=Math.max(...points.map(p=>p[0]));
    const minV=Math.min(...points.map(p=>p[1])),maxV=Math.max(...points.map(p=>p[1]));
    if(maxU>=loU&&minU<=hiU&&maxV>=loV&&minV<=hiV)found.push(i);
  });
  return found;
}

export function deriveParts(mesh:Mesh):Part[] {
  const all=mesh.faces.map((_,i)=>i);
  const sources:[string,(face:Face)=>string][]=[
    ['mesh',face=>face.sourceRef?.object||''],
    ['object',face=>face.object||''],
    ['group',face=>face.group||''],
    ['material',face=>face.material||''],
  ];
  for(const [,getName] of sources){
    const labels=new Set(mesh.faces.map(getName).filter(Boolean));
    if(labels.size>1){
      const groups=new Map<string,number[]>();
      mesh.faces.forEach((face,i)=>{const label=getName(face)||'Unassigned';if(!groups.has(label))groups.set(label,[]);groups.get(label)!.push(i)});
      return [...groups].map(([name,faceIndices],i)=>({id:`part-${i}`,name,faceIndices}));
    }
  }
  const parent=all.slice();
  const find=(i:number):number=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}return i};
  const union=(a:number,b:number)=>{const x=find(a),y=find(b);if(x!==y)parent[y]=x};
  const firstFace=new Map<number,number>();
  mesh.faces.forEach((face,i)=>face.v.forEach(vertex=>{const first=firstFace.get(vertex);if(first===undefined)firstFace.set(vertex,i);else union(first,i)}));
  const components=new Map<number,number[]>();
  all.forEach(i=>{const root=find(i);if(!components.has(root))components.set(root,[]);components.get(root)!.push(i)});
  const sorted=[...components.values()].sort((a,b)=>b.length-a.length);
  if(sorted.length===1)return [{id:'part-0',name:mesh.name||'Whole mesh',faceIndices:all}];
  const threshold=Math.max(12,Math.floor(mesh.faces.length*0.003));
  const large=sorted.filter(faceIndices=>faceIndices.length>=threshold);
  const small=sorted.filter(faceIndices=>faceIndices.length<threshold);
  const parts=large.map((faceIndices,i)=>({id:`part-${i}`,name:`Part ${i+1}`,faceIndices}));
  if(small.length)parts.push({id:`part-${parts.length}`,name:`Small separate pieces (${small.length})`,faceIndices:small.flat()});
  return parts;
}

export function separateUVParts(mesh:Mesh, parts:Part[], margin=0.04):Mesh {
  if(!hasUV(mesh)||parts.length<2)throw new Error('At least two UV parts are required');
  const next:Mesh={...mesh,uvs:[],faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))};
  const cols=Math.ceil(Math.sqrt(parts.length)),rows=Math.ceil(parts.length/cols),cellW=1/cols,cellH=1/rows;
  const visited=new Set<number>();
  parts.forEach((part,partIndex)=>{
    const oldIndices=new Set<number>();
    part.faceIndices.forEach(faceIndex=>{if(visited.has(faceIndex))throw new Error('A face belongs to multiple parts');visited.add(faceIndex);mesh.faces[faceIndex].vt?.forEach(index=>oldIndices.add(index))});
    const coords=[...oldIndices].map(index=>mesh.uvs[index]);
    if(!coords.length)return;
    const minU=Math.min(...coords.map(uv=>uv[0])),maxU=Math.max(...coords.map(uv=>uv[0]));
    const minV=Math.min(...coords.map(uv=>uv[1])),maxV=Math.max(...coords.map(uv=>uv[1]));
    const width=Math.max(maxU-minU,1e-9),height=Math.max(maxV-minV,1e-9);
    const availableW=cellW*(1-2*margin),availableH=cellH*(1-2*margin),scale=Math.min(availableW/width,availableH/height);
    const offsetU=(partIndex%cols)*cellW+(cellW-width*scale)/2;
    const offsetV=Math.floor(partIndex/cols)*cellH+(cellH-height*scale)/2;
    const mapping=new Map<number,number>();
    oldIndices.forEach(index=>{const uv=mesh.uvs[index];mapping.set(index,next.uvs.push([offsetU+(uv[0]-minU)*scale,offsetV+(uv[1]-minV)*scale])-1)});
    part.faceIndices.forEach(faceIndex=>{const face=next.faces[faceIndex];if(face.vt)face.vt=face.vt.map(index=>mapping.get(index)!) as Face['vt']});
  });
  if(visited.size!==mesh.faces.length)throw new Error('Some faces were not assigned to a part');
  return next;
}


export function projectFacesUV(mesh:Mesh,faceIndices:number[]):Mesh {
  if(!faceIndices.length)return mesh;
  const vertexIds=[...new Set(faceIndices.flatMap(i=>mesh.faces[i]?.v??[]))];
  if(vertexIds.length<3)return mesh;
  const center:[number,number,number]=[0,0,0];vertexIds.forEach(i=>mesh.positions[i].forEach((value,j)=>center[j]+=value));center.forEach((_,j)=>center[j]/=vertexIds.length);
  const covariance=Array.from({length:3},()=>[0,0,0]);vertexIds.forEach(i=>{const p=mesh.positions[i].map((v,j)=>v-center[j]);for(let a=0;a<3;a++)for(let b=0;b<3;b++)covariance[a][b]+=p[a]*p[b]});
  const dot=(a:number[],b:number[])=>a.reduce((sum,v,i)=>sum+v*b[i],0);
  const normalize=(a:number[])=>{const size=Math.hypot(...a)||1;return a.map(v=>v/size)};
  const power=(orthogonal:number[]|null)=>{let axis=normalize(orthogonal?[0,1,0]:[1,1,1]);for(let n=0;n<50;n++){let next=covariance.map(row=>dot(row,axis));if(orthogonal)next=next.map((v,j)=>v-dot(next,orthogonal)*orthogonal[j]);axis=normalize(next)}return axis};
  const axisU=power(null),axisV=power(axisU);
  const points=vertexIds.map(i=>{const p=mesh.positions[i].map((v,j)=>v-center[j]);return [dot(p,axisU),dot(p,axisV)] as Vec2});
  const minU=Math.min(...points.map(p=>p[0])),maxU=Math.max(...points.map(p=>p[0])),minV=Math.min(...points.map(p=>p[1])),maxV=Math.max(...points.map(p=>p[1]));
  const scale=.9/Math.max(maxU-minU,maxV-minV,1e-9);
  const next:Mesh={...mesh,uvs:mesh.uvs.map(uv=>[...uv] as Vec2),faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))};
  const uvByVertex=new Map<number,number>();vertexIds.forEach((id,k)=>uvByVertex.set(id,next.uvs.push([.05+(points[k][0]-minU)*scale,.05+(points[k][1]-minV)*scale])-1));
  faceIndices.forEach(i=>{const face=next.faces[i];if(face)face.vt=face.v.map(id=>uvByVertex.get(id)!) as Face['vt']});
  return next;
}

export function applyUnwrappedUV(mesh:Mesh,faceIndices:number[],coordinates:Vec2[][]):Mesh {
  if(coordinates.length!==faceIndices.length||coordinates.some(face=>face.length!==3||face.some(uv=>uv.length!==2||uv.some(n=>!Number.isFinite(n)))))throw new Error('Invalid UV unwrap result');
  const next:Mesh={...mesh,uvs:mesh.uvs.map(uv=>[...uv] as Vec2),faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))};
  faceIndices.forEach((faceIndex,i)=>{next.faces[faceIndex].vt=coordinates[i].map(uv=>next.uvs.push([uv[0],uv[1]])-1) as Face['vt']});
  return next;
}

export function transformFacesUV(mesh:Mesh, faceIndices:number[], mode:'rotate'|'scale', amount:number):Mesh {
  if(!faceIndices.length || !Number.isFinite(amount) || (mode==='rotate'&&amount===0) || (mode==='scale'&&amount===1))return mesh;
  const next:Mesh={...mesh,uvs:mesh.uvs.map(uv=>[...uv] as Vec2),faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))};
  const selected=new Set(faceIndices),outside=new Set<number>();
  next.faces.forEach((face,i)=>{if(!selected.has(i))face.vt?.forEach(index=>outside.add(index))});
  const detached=new Map<number,number>(),targets=new Set<number>();
  for(const i of selected){const face=next.faces[i];if(!face?.vt)continue;face.vt=face.vt.map(index=>{if(!outside.has(index))return index;if(!detached.has(index))detached.set(index,next.uvs.push([...next.uvs[index]])-1);return detached.get(index)!}) as Face['vt'];face.vt!.forEach(index=>targets.add(index))}
  if(!targets.size)return mesh;
  const center=[0,0];targets.forEach(i=>{center[0]+=next.uvs[i][0];center[1]+=next.uvs[i][1]});center[0]/=targets.size;center[1]/=targets.size;
  const c=Math.cos(amount),s=Math.sin(amount);
  targets.forEach(i=>{const x=next.uvs[i][0]-center[0],y=next.uvs[i][1]-center[1];next.uvs[i]=mode==='rotate'?[center[0]+x*c-y*s,center[1]+x*s+y*c]:[center[0]+x*amount,center[1]+y*amount]});
  return next;
}

export function moveUVVertex(mesh:Mesh, faceIndex:number, corner:number, du:number,dv:number):Mesh {
  if((!du&&!dv)||corner<0||corner>2||!mesh.faces[faceIndex]?.vt)return mesh;
  const next:Mesh={...mesh,uvs:mesh.uvs.map(uv=>[...uv] as Vec2),faces:mesh.faces.map(face=>({...face,vt:face.vt?[...face.vt] as Face['vt']:null}))};
  const face=next.faces[faceIndex],index=face.vt![corner];
  const shared=next.faces.some((f,i)=>f.vt?.some((j,k)=>j===index&&(i!==faceIndex||k!==corner)));
  const target=shared?next.uvs.push([...next.uvs[index]])-1:index;
  face.vt![corner]=target;next.uvs[target]=[next.uvs[target][0]+du,next.uvs[target][1]+dv];
  return next;
}

export function serializeOBJ(mesh:Mesh):string {
  const lines=['# MOOPING EASY ASSET STUDIO','o '+mesh.name];
  mesh.positions.forEach(p=>lines.push('v '+p.join(' ')));
  mesh.uvs.forEach(p=>lines.push('vt '+p.join(' ')));
  mesh.faces.forEach(f=>lines.push('f '+f.v.map((v,i)=>f.vt?`${v+1}/${f.vt[i]+1}`:`${v+1}`).join(' ')));
  return lines.join('\n')+'\n';
}
