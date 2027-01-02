import {useEffect,useRef,type RefObject} from "react";
import type Hls from "hls.js";
// A stalled manifest or unsupported adaptive stream must not leave a blank player.
export function useVideoSource(ref:RefObject<HTMLVideoElement>,id:string,hasHls:boolean,mode:"active"|"preload"|"off",autoplay:boolean){
  const auto=useRef(autoplay);auto.current=autoplay;
  useEffect(()=>{
    const video=ref.current;if(!video)return;
    const mp4="/api/v1/posts/"+id+"/video",manifest=mp4+"/hls";
    let closed=false,engine:Hls|undefined,fellBack=false,requested=false,timer:ReturnType<typeof setTimeout>|undefined;
    const clear=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined;};
    const play=()=>{if((auto.current||requested)&&document.visibilityState==="visible")void video.play().catch(()=>{});};
    const plain=()=>{if(closed)return;if(video.getAttribute("src")!==mp4){video.src=mp4;video.load();}play();};
    const fallback=()=>{if(closed||fellBack)return;fellBack=true;clear();engine?.destroy();engine=undefined;plain();};
    const arm=()=>{if(closed||fellBack||timer!==undefined||(!auto.current&&!requested))return;timer=setTimeout(fallback,6000);};
    const onPlay=()=>{requested=true;if(video.readyState<3)arm();};
    const onPause=()=>{requested=false;clear();};
    const onWaiting=()=>{if(!video.paused){requested=true;arm();}};
    const onPlaying=()=>clear();
    if(mode==="off"){video.pause();video.removeAttribute("src");video.load();return;}
    // Preserve a preloaded MP4 when it becomes the active reel.
    if(!hasHls||mode==="preload"){plain();return;}
    video.addEventListener("error",fallback);
    video.addEventListener("play",onPlay);
    video.addEventListener("pause",onPause);
    video.addEventListener("waiting",onWaiting);
    video.addEventListener("playing",onPlaying);
    arm();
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
    return()=>{closed=true;clear();video.removeEventListener("error",fallback);video.removeEventListener("play",onPlay);video.removeEventListener("pause",onPause);video.removeEventListener("waiting",onWaiting);video.removeEventListener("playing",onPlaying);engine?.destroy();video.pause();video.removeAttribute("src");video.load();};
  },[ref,id,hasHls,mode]);
}
