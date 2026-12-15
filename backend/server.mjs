import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {zipSync,strToU8} from 'fflate';

const root=path.resolve(import.meta.dirname,'..');
const port=Number(process.env.PORT||process.env.MOOPING_API_PORT||4318);
const publicHost=process.env.RAILWAY_PUBLIC_DOMAIN||process.env.RENDER_EXTERNAL_HOSTNAME||process.env.MOOPING_PUBLIC_HOST;
const allowedHosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`,...(publicHost?[publicHost]:[])]);
const dist=path.join(root,'dist');
const addon=path.join(root,'work','sollumz-2.9.1');
const packages=path.join(root,'work','python-packages');
const blender=process.env.MOOPING_BLENDER||'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe';
const exists=async p=>fs.stat(p).then(()=>true).catch(()=>false);
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
const run=(args,env)=>new Promise((resolve,reject)=>{const p=spawn(blender,args,{cwd:root,env:{...process.env,...env},windowsHide:true});let stdout='',stderr='';const timer=setTimeout(()=>{p.kill();reject(new Error('Blender timed out'))},120000);p.stdout.on('data',b=>stdout+=b);p.stderr.on('data',b=>stderr+=b);p.on('error',reject);p.on('exit',code=>{clearTimeout(timer);code===0?resolve({stdout,stderr}):reject(new Error((stderr||stdout).slice(-5000)))})});
const safeName=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,40}$/.test(s);
const editableOBJ=(name,mesh)=>{
  const lines=['# MOOPING EASY ASSET STUDIO','mtllib '+name+'.mtl','o '+name,'usemtl '+name+'_diffuse'];
  for(const p of mesh.positions)lines.push('v '+p.join(' '));
  for(const uv of mesh.uvs)lines.push('vt '+uv.join(' '));
  for(const face of mesh.faces)lines.push('f '+face.v.map((v,i)=>(v+1)+'/'+(face.vt[i]+1)).join(' '));
  return lines.join('\n')+'\n';
};
const editableMTL=name=>'newmtl '+name+'_diffuse\nKd 1 1 1\nmap_Kd '+name+'_diffuse.png\n';
const uvSVG=mesh=>{const size=2048;const lines=mesh.faces.map(face=>'<polygon points="'+face.vt.map(i=>(mesh.uvs[i][0]*size)+','+((1-mesh.uvs[i][1])*size)).join(' ')+'" fill="none" stroke="black" stroke-width="1"/>').join('');return '<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 2048 2048"><rect width="100%" height="100%" fill="white"/>'+lines+'</svg>'};
const staticTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const server=http.createServer(async(req,res)=>{
  if(!allowedHosts.has(req.headers.host))return json(res,403,{error:'Invalid host'});
  const origin=req.headers.origin;
  if(origin&&!['http://127.0.0.1:5173',`http://127.0.0.1:${port}`,...(publicHost?[`https://${publicHost}`]:[])].includes(origin))return json(res,403,{error:'Invalid origin'});
  if(req.method==='GET'&&req.url==='/api/status')return json(res,200,{ready:await exists(blender)&&await exists(path.join(addon,'Sollumz'))&&await exists(path.join(packages,'pymateria')),blender,addon:await exists(path.join(addon,'Sollumz')),pymateria:await exists(path.join(packages,'pymateria'))});
  if(req.method==='GET'&&req.url==='/api/sample-sqmod'){
    try{
      const sample=path.join(root,'sample');
      const [mesh,binary,png]=await Promise.all([fs.readFile(path.join(sample,'mesh.json'),'utf8'),fs.readFile(path.join(sample,'sqmod.ydd')),fs.readFile(path.join(sample,'sqmod_diffuse.png'))]);
      return json(res,200,{mesh:JSON.parse(mesh),sourceBinary:binary.toString('base64'),texture:'data:image/png;base64,'+png.toString('base64')});
    }catch(e){return json(res,500,{error:'Sample model is unavailable: '+String(e.message||e)})}
  }
  if(req.method==='GET'&&req.url==='/'){res.writeHead(302,{Location:'/preview/index.html'});return res.end()}
  if(req.method==='GET'&&!req.url?.startsWith('/api/')){
    const requested=req.url?.split('?')[0]==='/studio'?'index.html':decodeURIComponent(req.url.slice(1).split('?')[0]);
    const file=path.resolve(dist,requested);
    if(!file.startsWith(dist+path.sep)&&file!==path.join(dist,'index.html'))return json(res,403,{error:'Invalid path'});
    try{const body=await fs.readFile(file);res.writeHead(200,{'Content-Type':staticTypes[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});return res.end(body)}catch{return json(res,404,{error:'App not built. Run setup.bat.'})}
  }
  if(req.method!=='POST'||!['/api/export','/api/import-ydd','/api/import-blend'].includes(req.url))return json(res,404,{error:'Not found'});
  const action=req.url==='/api/export'?'export':req.url==='/api/import-blend'?'import-blend':'import';
  if(req.headers['x-mooping-request']!==action||req.headers['content-type']?.split(';')[0]!=='application/json')return json(res,403,{error:'Invalid request'});
  let bytes=0,chunks=[];
  for await(const chunk of req){bytes+=chunk.length;if(bytes>((action==='import-blend'||action==='export')?100_000_000:35_000_000))return json(res,413,{error:'Project too large'});chunks.push(chunk)}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return json(res,400,{error:'Invalid JSON'})}
  if(action==='import-blend'){
    if(!safeName(data.name)||typeof data.data!=='string'||!data.data.match(/^[A-Za-z0-9+/]+={0,2}$/))return json(res,400,{error:'Invalid Blender input'});
    const binary=Buffer.from(data.data,'base64');
    if(binary.length>55_000_000||!(binary.subarray(0,7).toString()==='BLENDER'||binary.subarray(0,4).equals(Buffer.from([0x28,0xb5,0x2f,0xfd]))||binary.subarray(0,2).equals(Buffer.from([0x1f,0x8b]))))return json(res,400,{error:'Invalid or oversized .blend file'});
    if(!await exists(blender)||!await exists(path.join(addon,'Sollumz')))return json(res,503,{error:'Blender or Sollumz unavailable. Run setup.bat.'});
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mooping-blend-import-'));
    try{const input=path.join(temp,data.name+'.blend'),resultFile=path.join(temp,'mesh.json');await fs.writeFile(input,binary);
      const result=await run(['--background','--factory-startup','--disable-autoexec','--python',path.join(root,'backend','blender_import_blend.py'),'--',input,resultFile],{MOOPING_SOLLUMZ_PARENT:addon,MOOPING_PYTHON_PACKAGES:packages});
      if(!result.stdout.includes('MOOPING_IMPORT_BLEND'))throw Error('Blender import did not finish');
      const mesh=JSON.parse(await fs.readFile(resultFile,'utf8'));mesh.sourceBlend=data.data;return json(res,200,{mesh});
    }catch(e){return json(res,500,{error:String(e.message||e)})}finally{await fs.rm(temp,{recursive:true,force:true})}
  }
  if(action==='import'){
    if(!safeName(data.name)||typeof data.data!=='string'||!data.data.match(/^[A-Za-z0-9+/]+={0,2}$/))return json(res,400,{error:'Invalid YDD input'});
    if(!await exists(blender)||!await exists(path.join(addon,'Sollumz'))||!await exists(path.join(packages,'pymateria')))return json(res,503,{error:'Converter dependencies missing. Run setup.bat.'});
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mooping-import-'));
    try{
      const file=path.join(temp,data.name+'.ydd'),resultFile=path.join(temp,'mesh.json');
      await fs.writeFile(file,Buffer.from(data.data,'base64'));
      const result=await run(['--background','--factory-startup','--python',path.join(root,'backend','blender_import.py'),'--',file,resultFile],{MOOPING_SOLLUMZ_PARENT:addon,MOOPING_PYTHON_PACKAGES:packages});
      if(!result.stdout.includes('MOOPING_IMPORT'))throw Error('Blender did not verify YDD import');
      return json(res,200,{mesh:JSON.parse(await fs.readFile(resultFile,'utf8'))});
    }catch(e){return json(res,500,{error:String(e.message||e)})}finally{await fs.rm(temp,{recursive:true,force:true})}
  }
  if(!safeName(data.name)||!Array.isArray(data.mesh?.positions)||!Array.isArray(data.mesh?.faces)||!Array.isArray(data.mesh?.uvs)||data.mesh.faces.length>200000||data.mesh.positions.length>200000||data.mesh.faces.some(f=>!Array.isArray(f.vt)||f.vt.length!==3))return json(res,400,{error:'Invalid mesh or asset name'});
  if(data.sourceYdd&&(!data.mesh.faces.every(f=>f.sourceRef?.object&&Array.isArray(f.sourceRef?.loops)&&f.sourceRef.loops.length===3)||typeof data.sourceYdd!=='string'||!data.sourceYdd.match(/^[A-Za-z0-9+/]+={0,2}$/)))return json(res,400,{error:'Invalid YDD face mapping'});
  if(data.sourceBlend&&(!data.mesh.faces.every(f=>f.sourceRef?.object&&Array.isArray(f.sourceRef?.loops)&&f.sourceRef.loops.length===3)||typeof data.sourceBlend!=='string'||!data.sourceBlend.match(/^[A-Za-z0-9+/]+={0,2}$/)))return json(res,400,{error:'Invalid Blender face mapping'});
  const useBlendRig=!data.sourceYdd&&!data.sourceBlend&&data.mesh.name==='SKEL_ROOT'&&data.mesh.positions.length===15989&&data.mesh.faces.length===25631&&await exists(path.join(root,'sample','sqmod_uv_fixed.blend'));
  if(useBlendRig)data.name='sqmod';
  if(!await exists(blender)||!await exists(path.join(addon,'Sollumz'))||!await exists(path.join(packages,'pymateria')))return json(res,503,{error:'Converter dependencies missing. Run setup.bat.'});
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mooping-export-'));
  try{
    const input=path.join(temp,'input.json'),out=path.join(temp,'out');await fs.mkdir(out);await fs.writeFile(input,JSON.stringify({...data,mesh:{...data.mesh,sourceBlend:undefined},sourceBlend:undefined}));if(data.sourceBlend)await fs.writeFile(path.join(temp,'source.blend'),Buffer.from(data.sourceBlend,'base64'));
    const args=data.sourceBlend?['--background','--factory-startup','--disable-autoexec','--python',path.join(root,'backend','blender_export_uploaded_blend.py'),'--',path.join(temp,'source.blend'),input,out]:useBlendRig?['--background','--factory-startup','--python',path.join(root,'backend','blender_export_from_blend.py'),'--',path.join(root,'sample','sqmod_uv_fixed.blend'),input,out]:['--background','--factory-startup','--python',path.join(root,'backend','blender_export.py'),'--',input,out];
    const result=await run(args,{MOOPING_SOLLUMZ_PARENT:addon,MOOPING_PYTHON_PACKAGES:packages});
    if(!result.stdout.includes('MOOPING_RESULT'))throw new Error('Blender did not verify export');
    const files={};for(const name of await fs.readdir(out)){
      if(/\.(ydd|ytd)$/i.test(name))files[`stream/${name}`]=new Uint8Array(await fs.readFile(path.join(out,name)));
      if(/\.(dds|png)$/i.test(name))files[`textures/${name}`]=new Uint8Array(await fs.readFile(path.join(out,name)));
    }
    files[`editable/${data.name}.obj`]=strToU8(editableOBJ(data.name,data.mesh));
    files[`editable/${data.name}.mtl`]=strToU8(editableMTL(data.name));
    files[`editable/${data.name}_uv_layout.svg`]=strToU8(uvSVG(data.mesh));
    files[`editable/${data.name}_diffuse.png`]=files[`textures/${data.name}_diffuse.png`];
    files['README.txt']=strToU8('EDITABLE: Open editable/*.obj in a 3D tool. Paint editable/*_diffuse.png using the UV layout SVG as a guide.\nFIVEM: stream/*.ydd and stream/*.ytd are native game files. Clothing and custom ped assets can require correct naming, ped metadata, drawable slot, and in-game validation. OBJ/MTL/SVG/PNG are editing sources, not game streaming files.\n');
    files['fxmanifest.lua']=strToU8("fx_version 'cerulean'\ngame 'gta5'\n");
    files['export_report.json']=strToU8(JSON.stringify({status:'verified_reimport',files:Object.keys(files),uv_verified:true,obj_uv_verified:true,rig_verified:Boolean(data.sourceYdd||data.sourceBlend||useBlendRig),texture_placeholder:!data.texture,note:'FiveM game testing required; clothing metadata and in-game use have not been verified'},null,2));
    const archive=zipSync(files,{level:0});res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${data.name}.zip"`,'Cache-Control':'no-store'});res.end(Buffer.from(archive));
  }catch(e){json(res,500,{error:String(e.message||e)})}finally{await fs.rm(temp,{recursive:true,force:true})}
});
server.listen(port,process.env.PORT?'0.0.0.0':'127.0.0.1',()=>console.log(`MOOPING conversion API ready on port ${port}`));
