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
};
type Incoming = Call & { caller: User };
type CallState = Call & {
  offer?: string | null;
  answer?: string | null;
  iceServers?: RTCIceServer[];
};
type Conversation = { id: string; other: User; updatedAt: string };
type Selected = { call: Call; clientId: string };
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
function gather(pc: RTCPeerConnection) {
  const hasCandidates = () => /(?:^|\r?\n)a=candidate:/m.test(pc.localDescription?.sdp ?? "");
  if (pc.iceGatheringState === "complete") return hasCandidates() ? Promise.resolve() : Promise.reject(new Error("No ICE candidates found. Check network and TURN credentials."));
  return new Promise<void>((resolve, reject) => {
    const clean = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") {
        clean();
        if (hasCandidates()) resolve();
        else reject(new Error("No ICE candidates found. Check network and TURN credentials."));
      } else if (pc.signalingState === "closed") {
        clean();
        reject(new Error("Call closed."));
      }
    };
    const timer = window.setTimeout(() => {
      clean();
      // An unreachable endpoint must not discard candidates from reachable ones.
      if (pc.signalingState !== "closed" && hasCandidates()) resolve();
      else reject(new Error("ICE gathering timed out without usable candidates. Check TURN credentials and network access."));
    }, 30000);
    pc.addEventListener("icegatheringstatechange", check);
    check();
  });
}
function ActiveCall({
  selected,
  onDone,
}: {
  selected: Selected;
  onDone: () => void;
}) {
  const { call, clientId } = selected;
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
    const alive = () => live.current;
    const fail = (e: unknown) => {
      if (!alive()) return;
      setError(msg(e));
      release();
      setConnection("Stopped");
      setStatus("ended");
      void endRequest().catch(() => {});
      void qc.invalidateQueries({ queryKey: ["calls"] });
    };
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
        setConnection(pc.connectionState);
        if (pc.connectionState === "failed")
          fail(
            new Error(
              state.iceServers?.some(s => (Array.isArray(s.urls) ? s.urls : [s.urls]).some(url => /^turns?:/.test(url))) ? "Peer connection failed. Check TURN credentials, firewall and network." : "Peer connection failed. Configure a TURN relay for calls across different networks.",
            ),
          );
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
        if (call.direction === "incoming")
          await pc.setRemoteDescription({ type: "offer", sdp: state.offer! });
        const type = call.direction === "outgoing" ? "offer" : "answer";
        await pc.setLocalDescription(
          type === "offer" ? await pc.createOffer() : await pc.createAnswer(),
        );
        await gather(pc);
        if (!alive()) return;
        const sdp = pc.localDescription?.sdp;
        if (!sdp) throw new Error("Missing local session description.");
        await api("/calls/" + call.id + "/signal", "PUT", {
          clientId,
          type,
          sdp,
        });
        if (type === "offer") offerSent = true;
        else answered = true;
      } catch (e) {
        fail(e);
      } finally {
        negotiating = false;
      }
    }
    async function poll() {
      if (!alive()) return;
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
          setConnection("Stopped");
          void qc.invalidateQueries({ queryKey: ["calls"] });
          return;
        }
        if (state.status === "accepted") {
          if (!negotiationStarted) negotiationStarted = Date.now();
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
          }
          if (pcRef.current?.connectionState === "connected")
            everConnected.current = true;
        }
      } catch (e) {
        if (!alive()) return;
        // Retry brief transport outages; the watchdog still enforces the session deadline.
        if (e instanceof TypeError && Date.now() - lastState < 15000) {
          timer = window.setTimeout(() => void poll(), 2000);
          return;
        }
        fail(e);
        return;
      }
      if (alive()) timer = window.setTimeout(() => void poll(), 2500);
    }
    const watchdog = window.setInterval(() => {
      if (alive() && Date.now() - lastState > 15000)
        fail(new Error("Call signaling connection lost."));
    }, 2000);
    void poll();
    return () => {
      window.clearInterval(watchdog);
      if (timer !== undefined) window.clearTimeout(timer);
      const wasLive = alive();
      release();
      if (wasLive) void endRequest().catch(() => {});
    };
  }, [call.id, call.direction, call.kind, clientId, qc]);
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
    <section className="card contentcard cl8-call">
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
export function CallsPage() {
  const qc = useQueryClient(),
    incoming = useIncoming(),
    [params] = useSearchParams();
  const [chosen, setChosen] = useState(params.get("conversation") ?? ""),
    [selected, setSelected] = useState<Selected | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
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
      setSelected({ call, clientId: a.clientId });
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
      setSelected({ call, clientId: a.clientId });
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
  if (selected)
    return (
      <ActiveCall
        key={selected.call.id}
        selected={selected}
        onDone={() => {
          setSelected(null);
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
