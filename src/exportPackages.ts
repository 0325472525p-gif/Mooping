import {strToU8,unzipSync,zipSync} from 'fflate';
export type ExportBundle={fileName:string;data:Uint8Array};
export type ExportBundles={openiv:ExportBundle;design:ExportBundle;extras:ExportBundle};
export function splitExportArchive(archive:Uint8Array,name:string):ExportBundles {
  const files=unzipSync(archive);
  const need=(path:string)=>{const file=files[path];if(!file)throw new Error('ไฟล์ส่งออกไม่ครบ: '+path);return file};
  const make=(fileName:string,items:Record<string,Uint8Array>):ExportBundle=>({fileName,data:zipSync(items,{level:0})});
  return {
    openiv:make('01_OpenIV_YDD_YTD_'+name+'.zip',{
      [name+'.ydd']:need('stream/'+name+'.ydd'),
      [name+'.ytd']:need('stream/'+name+'.ytd'),
    }),
    design:make('02_Design_OBJ_UV_'+name+'.zip',{
      [name+'.obj']:need('editable/'+name+'.obj'),
      [name+'.mtl']:need('editable/'+name+'.mtl'),
      [name+'_diffuse.png']:need('editable/'+name+'_diffuse.png'),
      [name+'_uv_layout.svg']:need('editable/'+name+'_uv_layout.svg'),
    }),
    extras:make('03_Extras_'+name+'.zip',{
      ['textures/'+name+'_diffuse.dds']:need('textures/'+name+'_diffuse.dds'),
      ['textures/'+name+'_diffuse.png']:need('textures/'+name+'_diffuse.png'),
      'export_report.json':need('export_report.json'),
      'fxmanifest.lua':need('fxmanifest.lua'),
      'README.txt':need('README.txt'),
    }),
  };
}
