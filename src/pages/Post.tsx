import { useState } from "react";
import { api, copy, currentEvent } from "../api";
import { NeedEvent } from "./Coach";

type PostOut = { text: string; tags: string[]; picture_idea: string; coach?: string };

export default function Post() {
  const ev = currentEvent();
  const [post, setPost] = useState<PostOut | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  if (!ev) return <NeedEvent />;

  async function write() {
    setBusy(true); setError("");
    try { setPost(await api("/coach-text", { body: { eventId: ev!.id, type: "going_post" } })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  const full = post ? `${post.text}\n\n${(post.tags ?? []).join(" ")}` : "";

  return (
    <div>
      <h1>“I'm going” post</h1>
      <p className="lead">Tell your network you'll be at {ev.name}, so the right people find you there.</p>
      <button onClick={write} disabled={busy}>{busy ? "Writing…" : post ? "Write a new one" : "Write my post"}</button>
      {error && <p className="error">{error}</p>}
      {post && (
        <div className="card">
          <pre className="post">{full}</pre>
          {post.picture_idea && <p className="small muted">📷 Picture idea: {post.picture_idea}</p>}
          {post.coach === "offline" && <p><span className="tag">Offline coach (simple rules)</span></p>}
          <div className="row">
            <button onClick={async () => { await copy(full); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "Copied ✓" : "Copy"}</button>
            <a className="btn ghost" href="https://www.linkedin.com/feed/?shareActive=true" target="_blank" rel="noreferrer">Open LinkedIn</a>
          </div>
        </div>
      )}
    </div>
  );
}
