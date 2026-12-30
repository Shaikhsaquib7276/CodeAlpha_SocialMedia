import { useEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Phone, Video, Mic, MicOff, MonitorUp, PhoneOff } from "lucide-react";
import { api, type User, type Page } from "./api";
import "./calls.css";
type Kind = "audio" | "video";
type Status =
  | "ringing"
  | "accepted"
  | "declined"
  | "canceled"
  | "missed"
  | "ended"
  | "expired";
type Call = {
  id: string;
  conversationId: string;
  kind: Kind;
  status: Status;
  direction: "incoming" | "outgoing";
  createdAt: string;
  acceptedAt?: string;
  endedAt?: string;
  epoch?: number;
};
type Incoming = Call & { caller: User };
type CallState = Call & {
  offer?: string | null;
  answer?: string | null;
  iceServers?: RTCIceServer[];
  candidates?: RTCIceCandidateInit[];
};
type Conversation = { id: string; other: User; updatedAt: string };
type Selected = { call: Call; clientId: string; peer?:User };
const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Call request failed.";
const label = (s: Status) =>
  ({
    ringing: "Ringing",
    accepted: "Accepted",
    declined: "Declined",
    canceled: "Canceled",
    missed: "Missed",
    ended: "Ended",
    expired: "Expired / disconnected",
  })[s];
const available = () =>
  window.isSecureContext &&
  typeof RTCPeerConnection !== "undefined" &&
  !!navigator.mediaDevices?.getUserMedia;
const incomingKey = ["calls", "incoming"];
const recoveryKey = (userId:string)=>"cl-call:"+userId;
function savedCall(userId:string):{id:string;clientId:string}|null{
  try{const value=JSON.parse(sessionStorage.getItem(recoveryKey(userId))??"null");
    return value&&/^[a-f0-9]{24}$/i.test(value.id)&&typeof value.clientId==="string"?value:null;
  }catch{return null;}
}
function rememberCall(userId:string,selected:Selected|null){
  try{if(selected)sessionStorage.setItem(recoveryKey(userId),JSON.stringify({id:selected.call.id,clientId:selected.clientId}));else sessionStorage.removeItem(recoveryKey(userId));}catch{}
}
export function ResumeCallBanner({userId}:{userId:string}){
  return savedCall(userId)?<Link className="follow cl-resume-call" to="/calls">Return to active call</Link>:null;
}
function useIncoming() {
  return useQuery({
    queryKey: incomingKey,
    queryFn: () => api<{ items: Incoming[] }>("/calls/incoming"),
    refetchInterval: 2500,
    refetchIntervalInBackground: true,
    staleTime: 0,
    retry: false,
  });
}
export function IncomingCallBanner() {
  const incoming = useIncoming(),
    first = incoming.data?.items[0];
  return first ? (
    <section className="card cl8-incoming-banner" role="status">
      <Phone size={20} />
      <div>
        <strong>{first.caller.displayName}</strong>
        <p>Incoming {first.kind} call</p>
      </div>
      <Link className="follow" to="/calls">
        View call
      </Link>
    </section>
  ) : null;
}
function ActiveCall({
  selected,
  onDone,
  onTerminal,
  onGeneration,
}: {
  selected: Selected;
  onDone: () => void;
  onTerminal:()=>void;
  onGeneration:(call:Call)=>void;
}) {
  const { call, clientId, peer } = selected;
  const epoch=call.epoch??0;
  const localEl = useRef<HTMLVideoElement>(null),
    remoteEl = useRef<HTMLVideoElement>(null),
    remoteAudio = useRef<HTMLAudioElement>(null),
    pcRef = useRef<RTCPeerConnection | null>(null),
    mediaRef = useRef<MediaStream | null>(null),
    screenRef = useRef<MediaStream | null>(null),
    live = useRef(true);
  const [status, setStatus] = useState<Status>(call.status),
    [connection, setConnection] = useState("Waiting"),
    [error, setError] = useState(""),
    [muted, setMuted] = useState(false),
    [cameraOff, setCameraOff] = useState(false),
    [sharing, setSharing] = useState(false),
    [shareBusy, setShareBusy] = useState(false),
    [needsPlayback, setNeedsPlayback] = useState(false);
  const qc = useQueryClient();
  const endRequest = () =>
    api("/calls/" + call.id + "/end", "PUT", { clientId });
  const remoteMedia = () => call.kind === "audio" ? remoteAudio.current : remoteEl.current;
  function release() {
    live.current = false;
    pcRef.current?.close();
    pcRef.current = null;
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    mediaRef.current = null;
    screenRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current = null;
    if (localEl.current) localEl.current.srcObject = null;
    const element = remoteMedia();
    if (element) element.srcObject = null;
    setNeedsPlayback(false);
  }
  async function end() {
    release();
    onTerminal();
    setConnection("Stopped");
    setStatus("ended");
    try {
      await endRequest();
    } catch (e) {
      setError(msg(e) + " Your local media has been stopped.");
    }
    await qc.invalidateQueries({ queryKey: ["calls"] });
  }
  useEffect(() => {
    live.current = true;
    let timer: number | undefined,
      negotiating = false,
      answered = false,
      offerSent = false,
      negotiationStarted = 0,
      lastState = Date.now();
    let polling=false, wakePending=false, candidateTimer:number|undefined, sendingCandidates=false, failureTimer:number|undefined;
    let candidateFailures=0;
    const localCandidates:RTCIceCandidateInit[]=[];
    const appliedCandidates=new Set<string>();
    let remoteReady=false;
    let disposed=false;
    const alive = () => live.current&&!disposed;
    const fail = (e: unknown) => {
      if (!alive()) return;
      setError(msg(e));
      release();
      onTerminal();
      setConnection("Stopped");
      setStatus("ended");
      void endRequest().catch(() => {});
      void qc.invalidateQueries({ queryKey: ["calls"] });
    };
    function scheduleCandidates(delay=120) {
      if (!alive() || candidateTimer!==undefined || sendingCandidates) return;
      candidateTimer=window.setTimeout(()=>{candidateTimer=undefined;void flushCandidates();},delay);
    }
    async function flushCandidates() {
      if (!alive() || sendingCandidates || !localCandidates.length) return;
      sendingCandidates=true;
      const batch=localCandidates.slice(0,12);
      let retry=false;
      try {
        await api("/calls/"+call.id+"/candidates","PUT",{clientId,epoch,candidates:batch});
        localCandidates.splice(0,batch.length);
        candidateFailures=0;
      } catch(e) {
        if (!alive()) return;
        if(msg(e).includes("Call negotiation changed")){localCandidates.length=0;wake();return;}
        if (++candidateFailures>=3) fail(e);
        else retry=true;
      } finally {
        sendingCandidates=false;
        if(alive()&&localCandidates.length) scheduleCandidates(retry?1000:120);
      }
    }
    async function applyCandidates(state:CallState) {
      const pc=pcRef.current;
      if(!pc||!remoteReady||!alive())return;
      for(const candidate of state.candidates??[]){
        const key=JSON.stringify(candidate);
        if(appliedCandidates.has(key))continue;
        await pc.addIceCandidate(candidate);
        appliedCandidates.add(key);
      }
    }
    async function makePeer(state: CallState) {
      if (!available())
        throw new Error(
          "Camera and microphone require HTTPS or localhost and a supported browser.",
        );
      setConnection("Requesting camera/microphone");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video:
          call.kind === "video"
            ? { width: { ideal: 640 }, height: { ideal: 480 } }
            : false,
      });
      if (!alive()) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error("Call ended.");
      }
      mediaRef.current = stream;
      if (localEl.current) localEl.current.srcObject = stream;
      setConnection("Connecting");
      const pc = new RTCPeerConnection({ iceServers: state.iceServers ?? [] });
      pcRef.current = pc;
      pc.onicecandidate = event => {
        if(!alive()||!event.candidate?.candidate)return;
        localCandidates.push(event.candidate.toJSON());
        scheduleCandidates();
      };
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      const remote = new MediaStream();
      const playRemote = () => {
        const element = remoteMedia();
        if (!alive() || !element || !remote.getTracks().length) return;
        if (element.srcObject !== remote) element.srcObject = remote;
        void element.play().then(() => { if (alive()) setNeedsPlayback(false); })
          .catch(() => { if (alive()) setNeedsPlayback(true); });
      };
      pc.ontrack = (e) => {
        if (!alive()) return;
        if (!remote.getTracks().some((t) => t.id === e.track.id)) remote.addTrack(e.track);
        e.track.addEventListener("unmute",playRemote);
        playRemote();
      };
      pc.onconnectionstatechange = () => {
        if (!alive()) return;
        setConnection(pc.connectionState === "disconnected" ? "Reconnecting" : pc.connectionState);
        if(pc.connectionState==="connected"){
          everConnected.current=true;
          if(failureTimer!==undefined)window.clearTimeout(failureTimer);
          failureTimer=undefined;
        }
        if(pc.connectionState==="failed" && failureTimer===undefined){
          failureTimer=window.setTimeout(()=>{
            failureTimer=undefined;
            if(alive()&&pc.connectionState==="failed")fail(new Error("Peer connection failed. Check TURN credentials, firewall and network."));
          },8000);
        }
      };
      return pc;
    }
    async function negotiate(state: CallState) {
      if (negotiating || !alive()) return;
      if (call.direction === "outgoing" && offerSent) return;
      if (call.direction === "incoming" && (!state.offer || answered)) return;
      negotiating = true;
      try {
        const pc = await makePeer(state);
        if (call.direction === "incoming") {
          await pc.setRemoteDescription({ type: "offer", sdp: state.offer! });
          remoteReady=true;
          await applyCandidates(state);
        }
        const type = call.direction === "outgoing" ? "offer" : "answer";
        const description=type === "offer" ? await pc.createOffer() : await pc.createAnswer();
        await pc.setLocalDescription(description);
        if (!alive()) return;
        const sdp = description.sdp;
        if (!sdp) throw new Error("Missing local session description.");
        await api("/calls/" + call.id + "/signal", "PUT", {
          clientId,
          epoch,
          type,
          sdp,
        });
        if (type === "offer") offerSent = true;
        else answered = true;
        wake();
      } catch (e) {
        if(msg(e).includes("Call negotiation changed"))wake();else fail(e);
      } finally {
        negotiating = false;
      }
    }
    function schedulePoll(delay:number){
      if(!alive())return;
      if(timer!==undefined)window.clearTimeout(timer);
      timer=window.setTimeout(()=>{timer=undefined;void poll();},delay);
    }
    function wake(){
      if(!alive())return;
      if(polling){wakePending=true;return;}
      schedulePoll(0);
    }
    function onCallChanged(event:Event){
      if((event as CustomEvent).detail===call.id)wake();
    }
    window.addEventListener("cl:call-changed",onCallChanged);
    async function poll() {
      if (!alive()||polling) return;
      polling=true;
      let nextDelay=2500;
      try {
        const state = await api<CallState>(
          "/calls/" + call.id + "/state",
          "PUT",
          { clientId },
        );
        if (!alive()) return;
        lastState = Date.now();
        setStatus(state.status);
        if (state.status !== "ringing" && state.status !== "accepted") {
          release();
          onTerminal();
          setConnection("Stopped");
          void qc.invalidateQueries({ queryKey: ["calls"] });
          return;
        }
        if (state.status === "accepted") {
          if((state.epoch??0)!==epoch){onGeneration(state);return;}
          if (!negotiationStarted) negotiationStarted = Date.now();
          if (!everConnected.current) nextDelay=1200;
          if (
            Date.now() - negotiationStarted > 90000 &&
            pcRef.current?.connectionState !== "connected" &&
            !everConnected.current
          ) {
            throw new Error("Call connection timed out. Try again or configure a reachable TURN relay for different networks.");
          }
          void negotiate(state);
          if (
            call.direction === "outgoing" &&
            offerSent &&
            state.answer &&
            !answered &&
            pcRef.current
          ) {
            await pcRef.current.setRemoteDescription({
              type: "answer",
              sdp: state.answer,
            });
            answered = true;
            remoteReady=true;
          }
          if(remoteReady && !negotiating) await applyCandidates(state);
          if (pcRef.current?.connectionState === "connected")
            everConnected.current = true;
        }
      } catch (e) {
        if (!alive()) return;
        // Retry brief transport outages; the watchdog still enforces the session deadline.
        if (e instanceof TypeError && Date.now() - lastState < 15000) {
          nextDelay=2000;
          return;
        }
        fail(e);
        return;
      } finally {
        polling=false;
        if(alive()) {const delay=wakePending?0:nextDelay;wakePending=false;schedulePoll(delay);}
      }
    }
    const watchdog = window.setInterval(() => {
      if (alive() && Date.now() - lastState > 15000)
        fail(new Error("Call signaling connection lost."));
    }, 2000);
    void poll();
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener("cl:call-changed",onCallChanged);
      if(candidateTimer!==undefined)window.clearTimeout(candidateTimer);
      if(failureTimer!==undefined)window.clearTimeout(failureTimer);
      if (timer !== undefined) window.clearTimeout(timer);
      disposed=true;
      // Explicit End ends the server call; a page reload releases local media only.
      // The lease bounds abandoned calls and permits an authorized reconnection.
      release();
    };
  }, [call.id, call.direction, call.kind, clientId, epoch, qc]);
  const everConnected = useRef(false);
  function toggleMic() {
    const t = mediaRef.current?.getAudioTracks()[0];
    if (t) {
      t.enabled = !t.enabled;
      setMuted(!t.enabled);
    }
  }
  function toggleCamera() {
    const t = mediaRef.current?.getVideoTracks()[0];
    if (t) {
      t.enabled = !t.enabled;
      setCameraOff(!t.enabled);
    }
  }
  async function stopShare() {
    const screen = screenRef.current,
      cam = mediaRef.current?.getVideoTracks()[0],
      sender = pcRef.current
        ?.getSenders()
        .find((s) => s.track?.kind === "video");
    screenRef.current = null;
    screen?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    if (live.current && cam && sender)
      try {
        await sender.replaceTrack(cam);
      } catch (e) {
        setError(msg(e));
      }
    setSharing(false);
  }
  async function startShare() {
    if (shareBusy) return;
    setShareBusy(true);
    setError("");
    let screen: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw new Error("Screen sharing is unavailable in this browser.");
      const sender = pcRef.current
        ?.getSenders()
        .find((s) => s.track?.kind === "video");
      if (!sender)
        throw new Error("Screen sharing requires an active video call.");
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (!live.current) {
        screen.getTracks().forEach((t) => t.stop());
        return;
      }
      const track = screen.getVideoTracks()[0];
      if (!track) throw new Error("No screen selected.");
      await sender.replaceTrack(track);
      if (!live.current) {
        screen.getTracks().forEach((t) => t.stop());
        return;
      }
      screenRef.current = screen;
      track.onended = () => void stopShare();
      setSharing(true);
    } catch (e) {
      screen?.getTracks().forEach((t) => t.stop());
      if (live.current) setError(msg(e));
    } finally {
      setShareBusy(false);
    }
  }
  const terminal = status !== "ringing" && status !== "accepted",
    ready = connection === "connected";
  return (
    <section className={"card contentcard cl8-call cl-call-screen "+(call.kind==="audio"?"cl-call-audio":"cl-call-video")}>
      <div className="cl-call-avatar">{peer?.displayName.charAt(0).toUpperCase()??(call.kind==="audio"?"☎":"▣")}</div>
      {peer&&<h1 className="cl-call-name">{peer.displayName}</h1>}
      <h2>
        {call.direction === "outgoing" ? "Outgoing" : "Incoming"} {call.kind}{" "}
        call
      </h2>
      <p role="status">
        {label(status)} · {connection}
      </p>
      <p className="small">
        Camera and microphone are used only for this call. No recording is
        provided.
      </p>
      <div className={"cl8-videos " + (call.kind === "audio" ? "audio" : "")}>
        <div>
          <span>Remote participant</span>
          {call.kind === "audio" ? <audio ref={remoteAudio} autoPlay controls aria-label="Remote call media" onPlaying={() => setNeedsPlayback(false)} /> : <video
            ref={remoteEl}
            autoPlay
            playsInline
            controls
            aria-label="Remote call media"
            onPlaying={() => setNeedsPlayback(false)}
          />}
          {needsPlayback && <button type="button" className="follow" onClick={() => void remoteMedia()?.play().then(() => setNeedsPlayback(false)).catch(() => setError("Tap the remote player controls to enable audio."))}>Enable remote audio/video</button>}
        </div>
        <div>
          <span>Your preview</span>
          <video
            ref={localEl}
            muted
            autoPlay
            playsInline
            aria-label="Your camera preview"
          />
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!terminal ? (
        <div className="actionrow">
          <button className="follow" disabled={!ready} onClick={toggleMic}>
            {muted ? <MicOff size={16} /> : <Mic size={16} />}{" "}
            {muted ? "Unmute" : "Mute"}
          </button>
          {call.kind === "video" && (
            <>
              <button
                className="follow"
                disabled={!ready || sharing}
                onClick={toggleCamera}
              >
                {cameraOff ? "Camera on" : "Camera off"}
              </button>
              <button
                className="follow"
                disabled={!ready || shareBusy}
                onClick={() => void (sharing ? stopShare() : startShare())}
              >
                <MonitorUp size={16} />{" "}
                {sharing ? "Stop sharing" : "Share screen"}
              </button>
            </>
          )}
          <button className="cl8-end" onClick={() => void end()}>
            <PhoneOff size={16} /> End call
          </button>
        </div>
      ) : (
        <button className="follow" onClick={onDone}>
          Back to calls
        </button>
      )}
    </section>
  );
}
export function CallsPage({userId}:{userId:string}) {
  const qc = useQueryClient(),
    incoming = useIncoming(),
    [params,setParams] = useSearchParams();
  const [chosen, setChosen] = useState(params.get("conversation") ?? ""),
    [selected, setSelected] = useState<Selected | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [recovering,setRecovering]=useState(()=>!!savedCall(userId));
  const restoreStarted=useRef(false);
  useEffect(()=>{
    if(restoreStarted.current)return;restoreStarted.current=true;
    const saved=savedCall(userId);
    if(!saved){setRecovering(false);return;}
    let active=true;
    void api<Call&{peer?:User}>("/calls/"+saved.id+"/resume","PUT",{clientId:saved.clientId}).then(call=>{
      if(!active)return;setSelected({call,clientId:saved.clientId,peer:call.peer});
    }).catch(e=>{if(active){rememberCall(userId,null);setError(msg(e));}}).finally(()=>{if(active)setRecovering(false);});
    return()=>{active=false;};
  },[userId]);
  const list = useInfiniteQuery({
    queryKey: ["conversations"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Conversation>>(
        "/conversations" + (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const history = useInfiniteQuery({
    queryKey: ["calls", "history"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Call>>(
        "/calls/history" + (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 10000,
  });
  useEffect(() => {
    if (params.get("conversation")) setChosen(params.get("conversation")!);
  }, [params]);
  const attempt = useRef<{
    conversation: string;
    kind: Kind;
    clientId: string;
  } | null>(null);
  async function start(kind: Kind) {
    if (!available()) {
      setError("Calling requires a supported browser and HTTPS or localhost.");
      return;
    }
    if (!chosen || busy) return;
    setBusy(true);
    setError("");
    const a =
      attempt.current?.conversation === chosen && attempt.current?.kind === kind
        ? attempt.current
        : { conversation: chosen, kind, clientId: crypto.randomUUID() };
    attempt.current = a;
    try {
      const call = await api<Call>("/calls", "POST", {
        conversationId: chosen,
        kind,
        clientId: a.clientId,
      });
      const next={ call, clientId: a.clientId, peer:list.data?.pages.flatMap(p=>p.items).find(c=>c.id===chosen)?.other };
      rememberCall(userId,next);setSelected(next);
      attempt.current = null;
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }
  const acceptAttempt = useRef<{ id: string; clientId: string } | null>(null);
  async function accept(item: Incoming) {
    if (!available()) {
      setError("Calling requires a supported browser and HTTPS or localhost.");
      return;
    }
    setBusy(true);
    setError("");
    const a =
      acceptAttempt.current?.id === item.id
        ? acceptAttempt.current
        : { id: item.id, clientId: crypto.randomUUID() };
    acceptAttempt.current = a;
    try {
      const call = await api<Call>("/calls/" + item.id + "/accept", "PUT", {
        clientId: a.clientId,
      });
      const next={call,clientId:a.clientId,peer:item.caller};rememberCall(userId,next);setSelected(next);
      acceptAttempt.current = null;
      await qc.invalidateQueries({ queryKey: incomingKey });
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }
  async function decline(id: string) {
    setBusy(true);
    setError("");
    try {
      await api("/calls/" + id + "/decline", "PUT");
      await qc.invalidateQueries({ queryKey: ["calls"] });
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }
  const autoStarted=useRef("");
  useEffect(()=>{
    const conversation=params.get("conversation"),kind=params.get("kind");
    if(!conversation||chosen!==conversation||busy||selected||recovering||!["audio","video"].includes(kind??""))return;
    const key=conversation+":"+kind;if(autoStarted.current===key)return;
    autoStarted.current=key;
    setParams({conversation},{replace:true});
    void start(kind as Kind);
  },[params,chosen,busy,selected,recovering]);
  if(recovering)return <section className="card contentcard"><p role="status">Reconnecting your call…</p></section>;
  if (selected)
    return (
      <ActiveCall
        key={selected.call.id+":"+(selected.call.epoch??0)}
        selected={selected}
        onTerminal={()=>rememberCall(userId,null)}
        onGeneration={call=>setSelected(current=>current?{...current,call}:null)}
        onDone={() => {
          rememberCall(userId,null);setSelected(null);
          void qc.invalidateQueries({ queryKey: ["calls"] });
        }}
      />
    );
  const conversations = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <section className="card contentcard">
        <h2>Incoming calls</h2>
        {incoming.isError && <p className="error">{msg(incoming.error)}</p>}
        {incoming.isPending && <p>Loading…</p>}
        {incoming.data?.items.length === 0 && (
          <p className="small">No incoming calls.</p>
        )}
        {incoming.data?.items.map((c) => (
          <div className="cl8-invite" key={c.id}>
            <strong>
              {c.caller.displayName} · {c.kind}
            </strong>
            <div className="actionrow">
              <button
                className="primary"
                disabled={busy}
                onClick={() => void accept(c)}
              >
                Accept
              </button>
              <button
                className="follow"
                disabled={busy}
                onClick={() => void decline(c.id)}
              >
                Decline
              </button>
            </div>
          </div>
        ))}
      </section>
      <section className="card contentcard">
        <h2>Start a call</h2>
        <p className="small">
          One-to-one calls are available between mutually following accounts.
          The other person must accept before media is requested.
        </p>
        <label>
          Conversation
          <select
            className="field"
            value={chosen}
            disabled={busy}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">Choose a conversation</option>
            {chosen && !conversations.some((c) => c.id === chosen) && (
              <option value={chosen}>Selected conversation</option>
            )}
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.other.displayName} (@{c.other.username})
              </option>
            ))}
          </select>
        </label>
        {list.isError && <p className="error">{msg(list.error)}</p>}
        {list.hasNextPage && (
          <button className="link" onClick={() => void list.fetchNextPage()}>
            More conversations
          </button>
        )}
        <div className="actionrow cl8-start">
          <button
            className="primary"
            disabled={busy || !chosen}
            onClick={() => void start("audio")}
          >
            <Phone size={17} /> Audio call
          </button>
          <button
            className="follow"
            disabled={busy || !chosen}
            onClick={() => void start("video")}
          >
            <Video size={17} /> Video call
          </button>
        </div>
        <Link className="link" to="/messages">
          Open messages
        </Link>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      <section className="card contentcard">
        <h2>Call history</h2>
        <p className="small">
          Invitation outcomes retained for up to 30 days. Accepted does not
          prove that media connected.
        </p>
        {history.isError && <p className="error">{msg(history.error)}</p>}
        {history.data?.pages
          .flatMap((p) => p.items)
          .map((c) => (
            <div className="cl8-history" key={c.id}>
              <div>
                <strong>
                  {c.direction} {c.kind} · {label(c.status)}
                </strong>
                <p className="small">
                  {new Date(c.createdAt).toLocaleString()}
                </p>
              </div>
              <Link className="link" to={"/messages/" + c.conversationId}>
                Conversation
              </Link>
            </div>
          ))}
        {history.data?.pages.every((p) => !p.items.length) && (
          <p className="small">No finished calls.</p>
        )}
        {history.hasNextPage && (
          <button
            className="follow"
            onClick={() => void history.fetchNextPage()}
          >
            More history
          </button>
        )}
      </section>
    </>
  );
}
