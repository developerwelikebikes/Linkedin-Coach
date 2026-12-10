import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, currentEvent, setCurrentEvent } from "../api";

// Continue on another device, like WhatsApp Web.
//  /pair            on the NEW screen (PC): shows a QR + code and waits.
//  /pair?code=XXXX  on the phone that already joined: "Approve" sends your profile over.
export default function Pair() {
  const [params] = useSearchParams();
  const code = params.get("code");
  return code ? <Approve code={code.toUpperCase()} /> : <Receive />;
}

function Receive() {
  const [code, setCode] = useState<string | null>(null);
  const [base, setBase] = useState(location.origin);
  const [status, setStatus] = useState<"waiting" | "done" | "expired">("waiting");
  const [error, setError] = useState("");
  const timer = useRef<number | undefined>(undefined);

  async function start() {
    setError(""); setStatus("waiting");
    try { const r = await api("/pair/start", { method: "POST" }); setCode(r.code); }
    catch (e: any) { setError(e.message); }
  }
  useEffect(() => {
    // phones must reach this server: use the public link (tunnel), not localhost
    api("/config").then((c) => c.publicUrl && setBase(c.publicUrl.replace(/\/$/, ""))).catch(() => {});
    start();
  }, []);

  useEffect(() => {
    if (!code) return;
    const poll = async () => {
      const r = await api(`/pair/${code}`).catch(() => null);
      if (!r) return;
      if (r.status === "done") {
        localStorage.setItem("lc_user", r.token);
        setCurrentEvent(r.event);
        setStatus("done");
        setTimeout(() => location.assign("/map"), 900); // full reload so the whole app uses the new id
      } else if (r.status === "expired") setStatus("expired");
    };
    timer.current = window.setInterval(poll, 2000);
    return () => clearInterval(timer.current);
  }, [code]);
  useEffect(() => { if (status !== "waiting") clearInterval(timer.current); }, [status]);

  const url = code ? `${base}/pair?code=${code}` : "";
  const here = currentEvent();
  return (
    <div style={{ textAlign: "center" }}>
      <h1>Continue on this screen</h1>
      <p className="lead">Scan this with the phone where you already joined. Then tap <b>Approve</b> on the phone.</p>
      {error && <p className="error">{error}</p>}
      {status === "waiting" && code && (<>
        <div className="qr"><QRCodeSVG value={url} size={260} level="M" marginSize={2} /></div>
        <p className="muted small" style={{ margin: 0 }}>No camera? On the phone open <b>Continue on PC</b> and type</p>
        <p className="paircode">{code.slice(0, 4)} {code.slice(4)}</p>
        <p className="muted small">The code works once and expires in 5 minutes.</p>
      </>)}
      {status === "done" && <p className="ok" style={{ fontSize: 22 }}>✓ Connected. Opening your map…</p>}
      {status === "expired" && <div className="card"><p>The code expired.</p><button onClick={start}>Show a new code</button></div>}
      {here && status === "waiting" && <p className="small muted">This screen already joined {here.name}. After approving, it continues as the phone's profile.</p>}
    </div>
  );
}

function Approve({ code }: { code: string }) {
  const ev = currentEvent();
  const [state, setState] = useState<"ask" | "busy" | "done">("ask");
  const [error, setError] = useState("");
  async function approve() {
    setState("busy"); setError("");
    try { await api(`/pair/${code}/approve`, { body: { eventId: ev?.id } }); setState("done"); }
    catch (e: any) { setError(e.message); setState("ask"); }
  }
  if (!ev) return (
    <div className="card" style={{ marginTop: 24 }}>
      <h3>Open this on the phone where you joined</h3>
      <p className="muted">This device has not joined an event yet, so there is nothing to send.</p>
      <Link className="btn" to="/">Go to start</Link>
    </div>
  );
  return (
    <div style={{ textAlign: "center" }}>
      <h1>Use your profile on the other screen?</h1>
      <p className="lead">The other screen will see your map, matches and events for <b>{ev.name}</b>.</p>
      <p className="paircode">{code.slice(0, 4)} {code.slice(4)}</p>
      <p className="small muted">Check it is the same code as on the screen. Only approve a screen you own.</p>
      {error && <p className="error">{error}</p>}
      {state === "done"
        ? <p className="ok" style={{ fontSize: 22 }}>✓ Done. Look at the other screen.</p>
        : <div className="row" style={{ justifyContent: "center" }}>
            <button onClick={approve} disabled={state === "busy"}>{state === "busy" ? "Sending…" : "Approve"}</button>
            <Link className="btn ghost" to="/">Cancel</Link>
          </div>}
    </div>
  );
}

/** On the phone: type the code shown on the PC (when the camera is not an option). */
export function TypeCode() {
  const [code, setCode] = useState("");
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); const c = code.replace(/\s/g, "").toUpperCase(); if (c.length === 8) location.assign(`/pair?code=${c}`); }}>
      <input style={{ flex: 1, minWidth: 140, textTransform: "uppercase", letterSpacing: 2 }} placeholder="Code from the PC" value={code} onChange={(e) => setCode(e.target.value)} maxLength={9} />
      <button className="ghost">Continue on PC</button>
    </form>
  );
}
