import {useEffect,useRef,useState,type ReactNode,type RefObject} from "react";
const storageKey="cl-render-all-items";
const read=()=>{try{return localStorage.getItem(storageKey)!=="1";}catch{return true;}};
export function useWindowing(){
  const [enabled,setEnabled]=useState(read);
  useEffect(()=>{const change=()=>setEnabled(read());window.addEventListener("cl:windowing",change);return()=>window.removeEventListener("cl:windowing",change);},[]);
  return enabled;
}
export function WindowingSettings(){
  const enabled=useWindowing();
  return <section className="card contentcard"><h2>Long lists</h2><label><input type="checkbox" checked={!enabled} onChange={e=>{try{localStorage.setItem(storageKey,e.target.checked?"1":"0");window.dispatchEvent(new Event("cl:windowing"));}catch{}}}/> Keep every list item rendered (accessibility / assistive technology)</label><p className="small">By default, distant items in long feeds and chats are rendered as measured placeholders to reduce DOM work.</p></section>;
}
export function WindowedItem({children,enabled,root,chat=false}:{children:ReactNode;enabled:boolean;root?:RefObject<HTMLElement>;chat?:boolean}){
  const ref=useRef<HTMLDivElement>(null),pinned=useRef(false);
  const [placeholder,setPlaceholder]=useState<number|null>(null);
  useEffect(()=>{
    const el=ref.current;
    if(!enabled||!el||typeof IntersectionObserver==="undefined"){setPlaceholder(null);return;}
    const observer=new IntersectionObserver(entries=>{
      const entry=entries[0];if(!entry)return;
      if(entry.isIntersecting||pinned.current||el.contains(document.activeElement)){setPlaceholder(null);return;}
      const height=el.getBoundingClientRect().height;
      if(height>0)setPlaceholder(height);
    },{root:root?.current??null,rootMargin:chat?"900px 0px":"1400px 0px"});
    observer.observe(el);return()=>observer.disconnect();
  },[enabled,root,chat]);
  const pin=()=>{pinned.current=true;setPlaceholder(null);};
  return <div ref={ref} className={chat?"cl-windowed-chat":"cl-windowed-feed"} onFocusCapture={pin} onPointerDownCapture={e=>{if(e.target instanceof Element&&e.target.closest("button,a,input,textarea,select,video,[contenteditable]"))pin();}}
    style={placeholder===null?undefined:{height:placeholder}} data-windowed={placeholder===null?undefined:"true"} aria-hidden={placeholder!==null?true:undefined}>
    {placeholder===null?children:null}
  </div>;
}
