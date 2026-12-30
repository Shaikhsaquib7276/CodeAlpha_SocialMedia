import { useEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, uploadImage, type User, type Page } from "./api";
import "./phase4.css";
import { GroupManagement } from "./phase9";
import { LinkedText, MediaGallery } from "./media-ui";
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed";
type Story = {
  id: string;
  author: User;
  text: string;
  hasMedia: boolean;
  highlight: boolean;
  expiresAt: string;
  visibility: string;
};
export function Stories({ user }: { user: User }) {
  const qc = useQueryClient(),
    [text, setText] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [visibility, setVisibility] = useState("followers"),
    [selected, setSelected] = useState<string | null>(null),
    [viewers, setViewers] = useState<User[]>([]),
    [viewerCursor, setViewerCursor] = useState<string | null>(null),
    [showViewers, setShowViewers] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["stories"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Story>>("/stories" + (pageParam ? "?before=" + pageParam : "")),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 15000,
  });
  const stories = q.data?.pages.flatMap((p) => p.items) ?? [],
    story = stories.find((s) => s.id === selected);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["stories"] });
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function open(id: string) {
    setSelected(null);
    setShowViewers(false);
    setViewers([]);
    setViewerCursor(null);
    if (await act(() => api("/stories/" + id + "/view", "PUT")))
      setSelected(id);
  }
  async function loadViewers(after?: string) {
    if (!story) return;
    await act(async () => {
      const p = await api<Page<User>>(
        "/stories/" + story.id + "/viewers" + (after ? "?before=" + after : ""),
      );
      setViewers((v) => (after ? [...v, ...p.items] : p.items));
      setViewerCursor(p.nextCursor);
      setShowViewers(true);
    });
  }
  return (
    <section className="card contentcard">
      <h2>Stories & highlights</h2>
      <p className="small">
        Share a moment for 24 hours, or keep it as a highlight.
      </p>
      <form
        className="formstack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await act(async () => {
              const mediaId = file ? (await uploadImage(file)).id : undefined;
              await api("/stories", "POST", { text, mediaId, visibility });
            })
          ) {
            setText("");
            setFile(null);
            (document.getElementById("storyfile") as HTMLInputElement).value =
              "";
          }
        }}
      >
        <textarea
          className="field"
          aria-label="Story text"
          placeholder="Share a moment…"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
        />
        <label>
          Photo
          <input
            id="storyfile"
            className="field"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <label>
          Audience
          <select
            className="field"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value)}
          >
            <option value="followers">Followers</option>
            <option value="public">Public</option>
            <option value="only-me">Only me</option>
          </select>
        </label>
        <button className="primary" disabled={busy || (!text.trim() && !file)}>
          Publish story
        </button>
      </form>
      <div className="p4-storystrip">
        {stories.map((s) => (
          <button
            className={"p4-storytile " + (selected === s.id ? "selected" : "")}
            key={s.id}
            onClick={() => open(s.id)}
            disabled={busy}
          >
            <span className="p4-ring">
              {s.author.displayName.slice(0, 2).toUpperCase()}
            </span>
            <span>{s.author.displayName}</span>
            {s.highlight && <small>Highlight</small>}
          </button>
        ))}
      </div>
      {q.hasNextPage && (
        <button onClick={() => q.fetchNextPage()}>More stories</button>
      )}
      {story && (
        <article className="p4-storyviewer">
          <div className="sectionhead">
            <strong>{story.author.displayName}</strong>
            <button onClick={() => setSelected(null)}>Close</button>
          </div>
          {story.hasMedia && (
            <MediaGallery items={[{src:"/api/v1/stories/"+story.id+"/media",alt:"Story photo"}]}/>
          )}
          <p>{story.text}</p>
          <p className="small">
            {story.highlight
              ? "Saved highlight"
              : "Expires " + new Date(story.expiresAt).toLocaleString()}
          </p>
          {story.author.id === user.id && (
            <div className="actionrow">
              <button
                disabled={busy}
                onClick={() =>
                  act(() =>
                    api("/stories/" + story.id, "PATCH", {
                      highlight: !story.highlight,
                    }),
                  )
                }
              >
                {story.highlight ? "Remove highlight" : "Keep highlight"}
              </button>
              <button disabled={busy} onClick={() => loadViewers()}>
                Viewers
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  if (
                    confirm("Delete this story?") &&
                    (await act(() => api("/stories/" + story.id, "DELETE")))
                  )
                    setSelected(null);
                }}
              >
                Delete
              </button>
            </div>
          )}
          {showViewers && (
            <div>
              <strong>Viewers</strong>
              {viewers.map((v) => (
                <p key={v.id}>{v.displayName}</p>
              ))}
              {!viewers.length && <p>No viewers yet.</p>}
              {viewerCursor && (
                <button onClick={() => loadViewers(viewerCursor)}>
                  More viewers
                </button>
              )}
            </div>
          )}
        </article>
      )}
      {q.isPending && <p>Loading stories…</p>}
      {q.error && <p className="error">{errorText(q.error)}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!q.isPending && !stories.length && (
        <p className="small">No visible stories yet.</p>
      )}
    </section>
  );
}
type Group = {
  id: string;
  name: string;
  members: string[];
  available: boolean;
  isOwner: boolean;
};
type GroupMessage = {
  id: string;
  senderId: string;
  sender: string;
  text: string;
  createdAt: string;
  readBy: number;
};
export function Groups({
  user,
  connected,
}: {
  user: User;
  connected: boolean;
}) {
  const qc = useQueryClient(),
    [name, setName] = useState(""),
    [search, setSearch] = useState(""),
    [members, setMembers] = useState<User[]>([]),
    [id, setId] = useState(""),
    [managed, setManaged] = useState(""),
    [text, setText] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const pending = useRef<{ id: string; group: string; text: string } | null>(
      null,
    ),
    lastRead = useRef("");
  const people = useQuery({
    queryKey: ["groupPeople", search],
    queryFn: () =>
      api<{ items: User[] }>("/groups/eligible?q=" + encodeURIComponent(search)),
    staleTime: 0,
  });
  const groups = useInfiniteQuery({
    queryKey: ["groups"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Group>>("/groups" + (pageParam ? "?before=" + pageParam : "")),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: connected ? false : 10000,
  });
  const messages = useInfiniteQuery({
    queryKey: ["groupMessages", id],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<GroupMessage>>(
        "/groups/" +
          id +
          "/messages" +
          (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled: !!id,
    refetchInterval: connected ? false : 5000,
  });
  const newest = messages.data?.pages[0]?.items[0]?.id;
  useEffect(() => {
    if (
      id &&
      newest &&
      !messages.error &&
      document.visibilityState === "visible" &&
      lastRead.current !== id + newest
    ) {
      lastRead.current = id + newest;
      void api("/groups/" + id + "/read", "PUT", { messageId: newest }).catch(
        (e) => {
          lastRead.current = "";
          setError(errorText(e));
        },
      );
    }
  }, [id, newest, messages.error]);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card contentcard">
      <h2>Group conversations</h2>
      <p className="small">
        {connected ? "Live updates connected" : "Polling for new messages"} ·
        Create with 3–12 mutually following accounts
      </p>
      <form
        className="formstack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await act(async () => {
              const g = await api<{ id: string }>("/groups", "POST", {
                name,
                members: members.map((m) => m.id),
              });
              setId(g.id);
              await qc.invalidateQueries({ queryKey: ["groups"] });
            })
          ) {
            setName("");
            setMembers([]);
            setSearch("");
            setText("");
            pending.current = null;
          }
        }}
      >
        <label>
          Group name
          <input
            className="field"
            value={name}
            maxLength={60}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Find members
          <input
            className="field"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {people.data?.items
          .filter(
            (p) => p.id !== user.id && !members.some((m) => m.id === p.id),
          )
          .map((p) => (
            <button
              type="button"
              key={p.id}
              disabled={members.length >= 11}
              onClick={() => setMembers((m) => [...m, p])}
            >
              Add {p.displayName}
            </button>
          ))}
        {members.map((p) => (
          <button
            type="button"
            key={p.id}
            onClick={() => setMembers((m) => m.filter((x) => x.id !== p.id))}
          >
            Remove {p.displayName}
          </button>
        ))}
        {error&&<p className="error" role="alert">{error}</p>}
        <p className="small">{members.length} of 11 members selected · Choose at least two mutual contacts.</p>
        {people.isPending && <p className="small">Loading eligible contacts…</p>}
        {people.isSuccess && !people.data.items.length && <p className="small">No eligible contacts. Follow each other first, or try another name.</p>}
        <button className="primary" disabled={busy || !name.trim() || members.length < 2}>
          Create group
        </button>
      </form>
      {managed && (
        <GroupManagement
          key={managed}
          id={managed}
          userId={user.id}
          onClose={() => setManaged("")}
        />
      )}
      <div className="cl-chat">
        <div className="cl-conversations">
          {groups.data?.pages
            .flatMap((p) => p.items)
            .map((g) => (
              <div key={g.id}>
                <button
                  disabled={!g.available}
                  className={
                    "cl-conversation " + (id === g.id ? "selected" : "")
                  }
                  onClick={() => {
                    setId(g.id);
                    setText("");
                    pending.current = null;
                  }}
                >
                  {g.name}
                  {g.available ? " · " + g.members.length : ""}
                </button>
                {g.isOwner && (
                  <button className="link" onClick={() => setManaged(g.id)}>
                    Manage group
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (
                      confirm("Leave this group?") &&
                      (await act(() =>
                        api("/groups/" + g.id + "/membership", "DELETE"),
                      ))
                    ) {
                      if (id === g.id) setId("");
                      if (managed === g.id) setManaged("");
                      qc.removeQueries({ queryKey: ["groupMessages", g.id] });
                      await qc.invalidateQueries({ queryKey: ["groups"] });
                    }
                  }}
                >
                  Leave
                </button>
              </div>
            ))}
          {groups.hasNextPage && (
            <button onClick={() => groups.fetchNextPage()}>More groups</button>
          )}
        </div>
        <div className="cl-messages">
          {id ? (
            <>
              {messages.hasNextPage && (
                <button onClick={() => messages.fetchNextPage()}>
                  Older messages
                </button>
              )}
              <div className="cl-thread">
                {!messages.error &&
                  messages.data?.pages
                    .flatMap((p) => p.items)
                    .reverse()
                    .map((m) => (
                      <div
                        className={
                          "cl-bubble " + (m.senderId === user.id ? "mine" : "")
                        }
                        key={m.id}
                      >
                        <strong>{m.sender}</strong>
                        <p><LinkedText text={m.text}/></p>
                        <small>
                          {new Date(m.createdAt).toLocaleTimeString()} · Read by{" "}
                          {m.readBy}
                        </small>
                      </div>
                    ))}
              </div>
              <form
                className="formstack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const t = text.trim();
                  if (!t) return;
                  const msg =
                    pending.current?.group === id && pending.current.text === t
                      ? pending.current
                      : { id: crypto.randomUUID(), group: id, text: t };
                  pending.current = msg;
                  if (
                    await act(async () => {
                      await api("/groups/" + id + "/messages", "POST", {
                        clientId: msg.id,
                        text: t,
                      });
                      await qc.invalidateQueries({
                        queryKey: ["groupMessages", id],
                      });
                    })
                  ) {
                    setText("");
                    pending.current = null;
                  }
                }}
              >
                <textarea
                  className="field"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={2000}
                  aria-label="Group message"
                  required
                />
                <button
                  className="primary"
                  disabled={busy || !!messages.error || !text.trim()}
                >
                  Send
                </button>
              </form>
            </>
          ) : (
            <p>Select a group.</p>
          )}
        </div>
      </div>
      {[people.error, groups.error, messages.error]
        .filter(Boolean)
        .map((e, i) => (
          <p className="error" key={i}>
            {errorText(e)}
          </p>
        ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
