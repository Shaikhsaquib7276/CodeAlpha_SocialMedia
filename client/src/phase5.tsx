import React, { useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Flag, ShieldCheck } from "lucide-react";
import { api, uploadImage, type User, type Page } from "./api";
import "./phase5.css";
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed.";
const slots = ["avatar", "cover"] as const;
const mediaUrl = (u: User, slot: "avatar" | "cover") =>
  "/api/v1/users/" +
  u.id +
  "/profile-media/" +
  slot +
  "?v=" +
  encodeURIComponent(u.photoVersion ?? "");
export function AvatarPhoto({ user }: { user: User }) {
  return user.hasAvatar ? (
    <img
      key={mediaUrl(user, "avatar")}
      className="cl5-avatar-photo"
      src={mediaUrl(user, "avatar")}
      alt=""
      loading="lazy"
      decoding="async"
      onError={(e) => {
        e.currentTarget.style.display = "none";
      }}
    />
  ) : null;
}
export function ProfileCover({ user }: { user: User }) {
  return (
    <div className="cover cl5-cover">
      {user.hasCover && (
        <img
          key={mediaUrl(user, "cover")}
          src={mediaUrl(user, "cover")}
          alt="Profile cover"
          decoding="async"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      )}
    </div>
  );
}
export function ProfilePhotos({
  user,
  onUser,
}: {
  user: User;
  onUser: (u: User) => void;
}) {
  const qc = useQueryClient(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function save(slot: "avatar" | "cover", file: File | null) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (
        file &&
        (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          file.size > 8 * 1024 * 1024)
      )
        throw new Error("Choose a JPEG, PNG or WebP image up to 8 MB.");
      const mediaId = file ? (await uploadImage(file)).id : null;
      const result = await api<{ user: User }>("/profile-media", "PUT", {
        slot,
        mediaId,
      });
      onUser(result.user);
      await qc.invalidateQueries();
      setNotice("Profile photo updated.");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card contentcard">
      <h2>Profile photographs</h2>
      <p className="small">
        Private account images are available only to you and approved followers.
      </p>
      <div className="cl5-photo-grid">
        {slots.map((slot) => (
          <div key={slot}>
            <strong>{slot === "avatar" ? "Avatar" : "Cover photo"}</strong>
            {(slot === "avatar" ? user.hasAvatar : user.hasCover) ? (
              <img
                className="cl5-photo-preview"
                src={mediaUrl(user, slot)}
                alt={slot}
              />
            ) : (
              <div className="cl5-photo-preview empty">No image</div>
            )}
            <label className="small">
              Choose image
              <input
                disabled={busy}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (f) void save(slot, f);
                }}
              />
            </label>
            <button
              className="follow"
              disabled={
                busy || !(slot === "avatar" ? user.hasAvatar : user.hasCover)
              }
              onClick={() => void save(slot, null)}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <p role="status">{busy ? "Updating…" : notice}</p>
    </section>
  );
}
const reasons = [
  ["spam", "Spam"],
  ["harassment", "Harassment"],
  ["impersonation", "Impersonation"],
  ["hate", "Hateful content"],
  ["threat", "Threats"],
  ["sexual-content", "Inappropriate sexual content"],
  ["fraud", "Fraud"],
  ["copyright", "Copyright"],
  ["other", "Other"],
];
export function ReportButton({
  targetType,
  targetId,
}: {
  targetType: "post" | "user";
  targetId: string;
}) {
  const [open, setOpen] = useState(false),
    [reason, setReason] = useState("spam"),
    [details, setDetails] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false);
  return (
    <div className="cl5-report">
      {done ? (
        <p className="small" role="status">
          Report submitted for review.
        </p>
      ) : (
        <button
          className="link cl5-report-trigger"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Flag size={15} /> Report {targetType === "user" ? "account" : "post"}
        </button>
      )}
      {open && !done && (
        <form
          className="formstack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await api("/reports", "POST", {
                targetType,
                targetId,
                reason,
                details,
              });
              setDone(true);
              setOpen(false);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Reason
            <select
              className="field"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            >
              {reasons.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Details (optional)
            <textarea
              className="field"
              value={details}
              maxLength={500}
              onChange={(e) => setDetails(e.target.value)}
            />
          </label>
          <p className="small">
            Your report and details are shared with authorized staff. Do not
            include passwords or unrelated personal information.
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actionrow">
            <button className="primary" disabled={busy}>
              Submit report
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
type Report = {
  id: string;
  targetType: "post" | "user";
  targetId: string;
  reason: string;
  details: string;
  status: string;
  action?: string;
  note?: string;
  actorId: string | null;
  createdAt: string;
  resolvedAt?: string;
  preview: string | null;
  targetLabel: string | null;
  canRemove: boolean;
  canSuspend: boolean;
  failure?: string;
};
type Summary = {
  users: number;
  posts: number;
  comments: number;
  reactions: number;
  pending: number;
  resolved: number;
  processing: number;
  failed: number;
  suspended: number;
};
type Action = "dismiss" | "remove-post" | "suspend-user";
function ReportRow({ report, user }: { report: Report; user: User }) {
  const qc = useQueryClient(),
    [note, setNote] = useState(report.note ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function resolve(action: Action) {
    if (note.trim().length < 3) {
      setError("Enter a review note of at least 3 characters.");
      return;
    }
    if (
      action !== "dismiss" &&
      !confirm(
        action === "remove-post"
          ? "Remove this public post?"
          : "Suspend this account and revoke its sessions?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api("/moderation/reports/" + report.id, "PATCH", { action, note });
      await qc.invalidateQueries();
    } catch (e) {
      setError(message(e));
      await qc.invalidateQueries({ queryKey: ["moderation"] });
    } finally {
      setBusy(false);
    }
  }
  const pending = report.status === "pending",
    retry = report.status === "processing" && report.actorId === user.id;
  return (
    <article className="cl5-report-row">
      <div className="actionrow">
        <strong>
          {report.targetType === "post" ? "Post report" : "Account report"} ·{" "}
          {reasons.find((r) => r[0] === report.reason)?.[1] ?? report.reason}
        </strong>
        <span className="small">
          {new Date(report.createdAt).toLocaleString()}
        </span>
      </div>
      <p className="small">Target: {report.targetLabel ?? report.targetId}</p>
      <p>{report.details || "No additional details."}</p>
      {report.targetType === "post" && (
        <div className="cl5-review-preview">
          {report.preview === null
            ? "Post content is private or unavailable."
            : report.preview ||
              "Public media-only post; image preview is not included in this queue."}
        </div>
      )}
      <p className="small">
        Status: {report.status}
        {report.action ? " · " + report.action : ""}
      </p>
      {report.failure && <p className="error">{report.failure}</p>}
      {report.status === "resolved" ? (
        <p>Review note: {report.note}</p>
      ) : (
        (pending || retry || report.status === "failed") && (
          <div className="formstack">
            <label>
              Review note
              <textarea
                className="field"
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div className="actionrow">
              {(pending ||
                report.status === "failed" ||
                (retry && report.action === "dismiss")) && (
                <button
                  className="follow"
                  disabled={busy}
                  onClick={() => void resolve("dismiss")}
                >
                  Dismiss
                </button>
              )}
              {((pending && report.canRemove) ||
                (retry && report.action === "remove-post")) && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void resolve("remove-post")}
                >
                  Remove post
                </button>
              )}
              {user.role === "admin" &&
                ((pending && report.canSuspend) ||
                  (retry && report.action === "suspend-user")) && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void resolve("suspend-user")}
                  >
                    Suspend user
                  </button>
                )}
            </div>
          </div>
        )
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
export function Moderation({ user }: { user: User }) {
  const [status, setStatus] = useState("pending"),
    enabled = user.role === "admin" || user.role === "moderator";
  const summary = useQuery({
    queryKey: ["moderation", "summary"],
    queryFn: () => api<Summary>("/moderation/summary"),
    enabled,
  });
  const reports = useInfiniteQuery({
    queryKey: ["moderation", "reports", status],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Report>>(
        "/moderation/reports?status=" +
          status +
          (pageParam ? "&before=" + encodeURIComponent(pageParam) : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled,
  });
  if (!enabled)
    return (
      <section className="card contentcard">
        <h2>Access denied</h2>
        <p>Staff permissions are required.</p>
      </section>
    );
  const metrics = summary.data ? Object.entries(summary.data) : [];
  return (
    <>
      <section className="card contentcard">
        <h2 className="actionrow">
          <ShieldCheck size={22} /> Moderation dashboard
        </h2>
        <p className="small">Database metrics · {user.role}</p>
        {summary.error && (
          <p className="error" role="alert">
            {message(summary.error)}
          </p>
        )}
        {summary.isPending && <p>Loading metrics…</p>}
        <div className="cl5-metrics">
          {metrics.map(([key, value]) => (
            <div key={key}>
              <span className="small">{key}</span>
              <strong>{value.toLocaleString()}</strong>
            </div>
          ))}
        </div>
      </section>
      <section className="card contentcard">
        <h2>Report queue</h2>
        <label>
          Status
          <select
            className="field"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {["pending", "processing", "resolved", "failed"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {reports.isPending && <p>Loading reports…</p>}
        {reports.error && (
          <p role="alert" className="error">
            {message(reports.error)}
          </p>
        )}
        {reports.data?.pages
          .flatMap((p) => p.items)
          .map((r) => (
            <ReportRow key={r.id} report={r} user={user} />
          ))}
        {reports.data?.pages.every((p) => !p.items.length) && (
          <p className="small">No reports in this queue.</p>
        )}
        {reports.hasNextPage && (
          <button
            className="follow"
            disabled={reports.isFetchingNextPage}
            onClick={() => void reports.fetchNextPage()}
          >
            Load older reports
          </button>
        )}
      </section>
    </>
  );
}
