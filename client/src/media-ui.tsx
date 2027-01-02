import { useEffect, useRef, useState } from "react";
import { Download, X, Maximize2, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
export function DownloadMedia({src,label="Download"}:{src:string;label?:string}){
  return <a className="cl-download" href={src+(src.includes("?")?"&":"?")+"download=1"} download><Download size={16}/>{label}</a>;
}
export function MediaGallery({items}:{items:{src:string;alt:string}[]}){
  const [index,setIndex]=useState<number|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const current=index===null?null:items[index];
  useEffect(()=>{
    if(index!==null&&!dialog.current?.open)dialog.current?.showModal();
    else if(index===null&&dialog.current?.open)dialog.current.close();
  },[index]);
  useEffect(()=>{if(index===null)return;const listener=(e:KeyboardEvent)=>{
    if(e.key==="ArrowLeft")setIndex(i=>i===null?null:(i+items.length-1)%items.length);
    if(e.key==="ArrowRight")setIndex(i=>i===null?null:(i+1)%items.length);
  };window.addEventListener("keydown",listener);return()=>window.removeEventListener("keydown",listener);},[index,items.length]);
  return <>
    <div className="cl-gallery">{items.map((item,i)=><figure key={item.src}>
      <button type="button" className="cl-image-open" aria-label={"Preview "+item.alt} onClick={()=>setIndex(i)}>
        <img src={item.src} alt={item.alt} loading="lazy" decoding="async"/><span className="cl-image-expand"><Maximize2 size={16}/></span>
      </button><DownloadMedia src={item.src} label="Save image"/>
    </figure>)}</div>
    <dialog ref={dialog} className="cl-image-dialog" onClose={()=>setIndex(null)} onClick={e=>{if(e.target===e.currentTarget)setIndex(null);}}>
      {current&&<div className="cl-image-dialog-inner">
        <div className="cl-image-toolbar"><span>{(index??0)+1} / {items.length}</span><DownloadMedia src={current.src}/><button type="button" aria-label="Close preview" onClick={()=>setIndex(null)}><X/></button></div>
        <img src={current.src} alt={current.alt}/>
        {items.length>1&&<div className="cl-image-nav"><button type="button" aria-label="Previous image" onClick={()=>setIndex(i=>((i??0)+items.length-1)%items.length)}><ChevronLeft/></button><button type="button" aria-label="Next image" onClick={()=>setIndex(i=>((i??0)+1)%items.length)}><ChevronRight/></button></div>}
      </div>}
    </dialog>
  </>;
}
export function LinkedText({text}:{text:string}){
  // Render only explicit HTTP(S) links; never inject HTML or javascript URLs.
  return <>{text.split(/(https?:\/\/[^\s<>]+)/gi).map((part,i)=>{
    if(!/^https?:\/\//i.test(part))return part;
    const raw=part.replace(/[.,!?;:)\]}]+$/,"");
    try{
      const url=new URL(raw);
      if(!["http:","https:"].includes(url.protocol))return part;
      const trailing=part.slice(raw.length);
      return <span key={i}>{url.origin===location.origin&&!url.username&&!url.password&&/^\/posts\/[a-f0-9]{24}$/.test(url.pathname)?<Link to={url.pathname}>{raw}</Link>:<a href={url.href} target="_blank" rel="noopener noreferrer nofollow">{raw}</a>}{trailing}</span>;
    }catch{return part;}
  })}</>;
}
