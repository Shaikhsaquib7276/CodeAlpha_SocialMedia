import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api, currentToken, type Post } from "./api";
import "./phase7.css";
import { DownloadMedia } from "./media-ui";
import {useVideoSource} from "./adaptive-video";

const MAX_BYTES = 30 * 1024 * 1024;
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed.";
type Asset = {
  id: string;
  duration: number;
  width: number;
  height: number;
  size: number;
};
function uploadVideo(
  file: File,
  onProgress: (n: number) => void,
): Promise<Asset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/videos");
    xhr.timeout = 240000;
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("X-CSRF-Token", currentToken());
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.upload.onload = () => onProgress(100);
    xhr.onload = () => {
      let data: any;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && typeof data?.id === "string")
        resolve(data);
      else reject(new Error(data?.error ?? "Video upload failed."));
    };
    xhr.onerror = () => reject(new Error("Network error during video upload."));
    xhr.ontimeout = () => reject(new Error("Video processing timed out."));
    xhr.onabort = () => reject(new Error("Video upload cancelled."));
    xhr.send(file);
  });
}
export function VideoPlayer({ post }: { post: Post }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(""), [buffering, setBuffering] = useState(false);
  const [near,setNear]=useState(false);
  useVideoSource(ref,post.id,!!post.hasHls,post.hasHls&&!near?"off":"active",false);
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    if(typeof IntersectionObserver==="undefined"){setNear(true);return;}
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setNear(true);observer.disconnect();}},{rootMargin:"400px"});
    observer.observe(el);return()=>observer.disconnect();
  },[post.id]);
  useEffect(() => {
    setError("");
    setBuffering(false);
    const video = ref.current;
    if (!video) return;
    const observer = typeof IntersectionObserver === "undefined" ? null :
      new IntersectionObserver(entries => {
        if (entries.some(e => !e.isIntersecting)) video.pause();
      }, {threshold:0});
    observer?.observe(video);
    const visibility = () => {
      if (document.visibilityState !== "visible") video.pause();
    };
    document.addEventListener("visibilitychange",visibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange",visibility);
      video.pause();
    };
  }, [post.id]);
  function retry() {
    setError("");
    setBuffering(true);
    const video = ref.current;
    if (!video) return;
    video.load();
    void video.play().catch(() => setBuffering(false));
  }
  return (
    <div className="cl7-player">
      <video
        ref={ref}
        controls
        playsInline
        preload="none"
        poster={"/api/v1/posts/" + post.id + "/video/poster"}
        src={!post.hasHls?"/api/v1/posts/"+post.id+"/video":undefined}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => {setBuffering(false);setError("");}}
        onCanPlay={() => setBuffering(false)}
        onPause={() => setBuffering(false)}
        onError={() => {
          setBuffering(false);
          const code = ref.current?.error?.code;
          setError(code === 3 || code === 4
            ? "This video cannot be decoded or loaded. Try again or upload a new MP4."
            : "Video could not be loaded. Check your connection or sign in again.");
        }}
        aria-label={"Short video by " + post.author.displayName}
      />
      <DownloadMedia src={"/api/v1/posts/"+post.id+"/video"} label="Download video"/>
      {buffering && !error && <p role="status" className="small">Loading video…</p>}
      {error && <div className="actionrow"><p className="error" role="alert">{error}</p>
        <button type="button" className="follow" onClick={retry}>Retry video</button></div>}
    </div>
  );
}
export function SharePost({ id }: { id: string }) {
  const [notice, setNotice] = useState(""),
    [show, setShow] = useState(false);
  const url = new URL("/posts/" + id, window.location.origin).href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Post link copied.");
      setShow(false);
    } catch {
      setShow(true);
      setNotice("Copy the link manually.");
    }
  }
  return (
    <div className="cl7-share">
      <button className="link" type="button" onClick={() => void copy()}>
        Share link
      </button>
      {show && (
        <input
          aria-label="Post link"
          className="field"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <span className="small" role="status">
        {notice}
      </span>
    </div>
  );
}
export function ReelComposer() {
  const qc = useQueryClient(),
    navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null),
    [text, setText] = useState(""),
    [visibility, setVisibility] = useState<Post["visibility"]>("public"),
    [progress, setProgress] = useState(0),
    [asset, setAsset] = useState<Asset | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function publish() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const uploaded = asset ?? (await uploadVideo(file, setProgress));
      setAsset(uploaded);
      const post = await api<Post>("/posts", "POST", {
        text,
        visibility,
        videoId: uploaded.id,
      });
      await qc.invalidateQueries();
      navigate("/posts/" + post.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card contentcard cl7-composer">
      <div className="sectionhead">
        <h2>Create a reel</h2>
        <Link className="link" to="/reels">
          Browse reels
        </Link>
      </div>
      <p className="small">
        MP4 or WebM · up to 30 MB and 60 seconds. Videos are compressed and
        stored privately. Share only content you have permission to upload.
      </p>
      <form
        className="formstack"
        onSubmit={(e) => {
          e.preventDefault();
          void publish();
        }}
      >
        <label>
          Video
          <input
            type="file"
            accept="video/mp4,video/webm"
            disabled={busy}
            onChange={(e) => {
              setAsset(null);
              setProgress(0);
              setError("");
              const f = e.target.files?.[0];
              if (
                f &&
                (!["video/mp4", "video/webm"].includes(f.type) ||
                  f.size > MAX_BYTES ||
                  f.size < 1)
              ) {
                setFile(null);
                e.currentTarget.value = "";
                setError("Choose an MP4 or WebM file up to 30 MB.");
                return;
              }
              setFile(f ?? null);
            }}
          />
        </label>
        {file && (
          <p className="small">
            {file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB
          </p>
        )}
        <label>
          Caption
          <textarea
            className="field"
            maxLength={2000}
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            placeholder="Tell your circle about this video"
          />
        </label>
        <label>
          Visibility
          <select
            className="field"
            value={visibility}
            disabled={busy}
            onChange={(e) =>
              setVisibility(e.target.value as Post["visibility"])
            }
          >
            <option value="public">Public</option>
            <option value="followers">Followers</option>
            <option value="only-me">Only me</option>
          </select>
        </label>
        {(busy || asset) && (
          <div role="status" className="cl7-progress">
            <progress max={100} value={asset ? 100 : progress} />
            <span>
              {asset
                ? "Video processed"
                : progress === 100
                  ? "Processing video…"
                  : "Uploading " + progress + "%"}
            </span>
          </div>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={!file || busy}>
          {busy ? "Working…" : asset ? "Retry publishing" : "Publish reel"}
        </button>
      </form>
    </section>
  );
}
