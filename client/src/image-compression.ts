// Preserve the original on unsupported browsers, animated images or ineffective compression.
export async function compressImage(file:File):Promise<File>{
  if(file.size<256*1024||file.size>8*1024*1024||!["image/jpeg","image/png","image/webp"].includes(file.type)||typeof createImageBitmap==="undefined")return file;
  let bitmap:ImageBitmap|undefined;
  try{
    const header=new Uint8Array(await file.slice(0,65536).arrayBuffer());
    if(file.type==="image/webp"&&header[12]===86&&header[13]===80&&header[14]===56&&header[15]===88&&(header[20]&2))return file;
    if(file.type==="image/png"&&new TextDecoder("latin1").decode(header).includes("acTL"))return file;
    bitmap=await createImageBitmap(file,{imageOrientation:"from-image"});
    if(bitmap.width*bitmap.height>24_000_000)return file;
    const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    const ctx=canvas.getContext("2d");if(!ctx)return file;
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const format=file.type==="image/jpeg"?"image/jpeg":"image/webp";
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,format,.82));
    canvas.width=canvas.height=1;
    if(!blob||blob.type!==format||blob.size>=file.size*.9)return file;
    return new File([blob],file.name.replace(/\.[^.]+$/,"")+(format==="image/jpeg"?".jpg":".webp"),{type:format,lastModified:file.lastModified});
  }catch{return file;}finally{bitmap?.close();}
}
