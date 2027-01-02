import {useEffect,useRef,type RefObject} from "react";
import type Hls from "hls.js";
// Keep HLS out of the initial bundle. All playlists/segments use authorized same-origin APIs.
export function useVideoSource(ref:RefObject<HTMLVideoElement>,id:string,hasHls:boolean,mode:"active"|"preload"|"off",autoplay:boolean){
  const auto=useRef(autoplay);auto.current=autoplay;
  useEffect(()=>{
    const video=ref.current;if(!video)return;
    const mp4="/api/v1/posts/"+id+"/video",manifest=mp4+"/hls";
    let closed=false,engine:Hls|undefined,fellBack=false;
    const play=()=>{if(auto.current&&document.visibilityState==="visible")void video.play().catch(()=>{});};
    const plain=()=>{if(closed)return;if(video.getAttribute("src")!==mp4){video.src=mp4;video.load();}play();};
    const fallback=()=>{if(closed||fellBack)return;fellBack=true;engine?.destroy();engine=undefined;plain();};
    if(mode==="off"){video.pause();video.removeAttribute("src");video.load();return;}
    if(!hasHls||mode==="preload"){plain();return;}
    video.addEventListener("error",fallback);
    if(video.canPlayType("application/vnd.apple.mpegurl")){
      video.src=manifest;video.load();play();
    }else{
      void import("hls.js").then(({default:Player})=>{
        if(closed||fellBack)return;
        if(!Player.isSupported()){fallback();return;}
        engine=new Player({enableWorker:false,maxBufferLength:12,maxMaxBufferLength:24,backBufferLength:12,capLevelToPlayerSize:true,manifestLoadingMaxRetry:1});
        engine.on(Player.Events.ERROR,(_event,data)=>{if(data.fatal)fallback();});
        engine.on(Player.Events.MANIFEST_PARSED,()=>play());
        engine.attachMedia(video);engine.loadSource(manifest);
      }).catch(fallback);
    }
    return()=>{closed=true;video.removeEventListener("error",fallback);engine?.destroy();video.pause();video.removeAttribute("src");video.load();};
  },[ref,id,hasHls,mode]);
}
