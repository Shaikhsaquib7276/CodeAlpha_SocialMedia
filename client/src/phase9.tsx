import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "./api";
import "./phase9.css";
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed.";
export function InterestSettings() {
  const qc = useQueryClient(),
    q = useQuery({
      queryKey: ["interests"],
      queryFn: () => api<{ interests: string[] }>("/preferences/interests"),
    });
  const [draft, setDraft] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const value = draft ?? q.data?.interests.join(", ") ?? "";
  async function save(clear = false) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const interests = clear
        ? []
        : value
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
      const result = await api<{ interests: string[] }>(
        "/preferences/interests",
        "PUT",
        { interests },
      );
      qc.setQueryData(["interests"], result);
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["feed"] });
      setNotice(clear ? "Interests cleared." : "Interests saved.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card contentcard">
      <h2>Choose your interests</h2>
      <p className="small">
        The For you feed shows posts matching up to 10 hashtags you choose. No
        activity tracking is used. These preferences are private and can be
        cleared at any time.
      </p>
      {q.isError && (
        <p role="alert" className="error">
          {errorText(q.error)}
        </p>
      )}
      <form
        className="formstack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Hashtags, separated by commas
          <input
            className="field"
            value={value}
            maxLength={500}
            placeholder="technology, books, travel"
            disabled={busy || q.isPending || q.isError}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="actionrow">
          <button
            className="primary"
            disabled={busy || q.isPending || q.isError}
          >
            Save interests
          </button>
          <button
            type="button"
            className="follow"
            disabled={busy || q.isPending || q.isError}
            onClick={() => void save(true)}
          >
            Clear interests
          </button>
        </div>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p role="status">{notice}</p>
      <Link className="link" to="/">
        Return to home feed
      </Link>
    </section>
  );
}
type Managed = {
  id: string;
  name: string;
  members: {
    id: string;
    displayName: string;
    username: string | null;
    canTransfer: boolean;
  }[];
};
export function GroupManagement({
  id,
  userId,
  onClose,
}: {
  id: string;
  userId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient(),
    q = useQuery({
      queryKey: ["groupManagement", id],
      queryFn: () => api<Managed>("/groups/" + id + "/management"),
      refetchInterval: 10000,
      retry: false,
    });
  const [draft, setDraft] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setDraft(null);
    setError("");
  }, [id]);
  async function action(
    data:
      | { action: "rename"; name: string }
      | { action: "remove" | "transfer"; userId: string },
  ) {
    setBusy(true);
    setError("");
    try {
      await api("/groups/" + id + "/management", "PATCH", data);
      setDraft(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["groups"] }),
        qc.invalidateQueries({ queryKey: ["groupMessages", id] }),
        qc.invalidateQueries({ queryKey: ["groupManagement", id] }),
      ]);
      if (data.action === "transfer") onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="cl9-manage">
      <div className="sectionhead">
        <h3>Group owner controls</h3>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
      {q.isPending && <p>Loading…</p>}
      {q.isError && (
        <p className="error" role="alert">
          {errorText(q.error)}
        </p>
      )}
      {q.data && !q.isError && (
        <>
          <form
            className="formstack"
            onSubmit={(e) => {
              e.preventDefault();
              void action({ action: "rename", name: draft ?? q.data!.name });
            }}
          >
            <label>
              Group name
              <input
                className="field"
                maxLength={60}
                required
                disabled={busy}
                value={draft ?? q.data.name}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
            <button className="primary" disabled={busy}>
              Rename
            </button>
          </form>
          <p className="small">
            Transfer ownership before leaving. Removed members lose future
            access to this conversation.
          </p>
          {q.data.members.map((m) => (
            <div className="cl9-member" key={m.id}>
              <div>
                <strong>{m.displayName}</strong>
                {m.username && <p className="small">@{m.username}</p>}
                {m.id === userId && <p className="small">Owner (you)</p>}
              </div>
              {m.id !== userId && (
                <div className="actionrow">
                  <button
                    className="follow"
                    disabled={busy || !m.canTransfer}
                    onClick={() => {
                      if (
                        confirm(
                          "Transfer ownership to this member? You will lose owner controls.",
                        )
                      )
                        void action({ action: "transfer", userId: m.id });
                    }}
                  >
                    Transfer
                  </button>
                  <button
                    className="follow"
                    disabled={busy}
                    onClick={() => {
                      if (confirm("Remove this member from the group?"))
                        void action({ action: "remove", userId: m.id });
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          ))}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
