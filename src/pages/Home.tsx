import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { currentEvent, ROLE_COLOR } from "../api";
import { TypeCode } from "./Pair";
import FindEvents from "./FindEvents";

export default function Home() {
  const ev = currentEvent();
  const [code, setCode] = useState("");
  const nav = useNavigate();
  return (
    <div>
      <h1>Visibility by intention.</h1>
      <p className="lead">A coach that makes your LinkedIn profile sharp and helps you meet the right people at events.</p>
      {ev ? (
        <div className="card">
          <h3>You joined: {ev.name}</h3>
          <div className="row" style={{ marginTop: 10 }}>
            <Link className="btn" to="/coach">Check my profile</Link>
            <Link className="btn" to="/map">See people</Link>
            <Link className="btn ghost" to={`/e/${ev.code}`}>Change my answers</Link>
          </div>
          <h3 style={{ marginTop: 18 }}>💻 Continue on your PC</h3>
          <p className="muted small" style={{ marginTop: 0 }}>On the PC open <b>{location.host}/pair</b> and scan its QR with this phone, or type its code here:</p>
          <TypeCode />
          <details style={{ marginTop: 14 }}>
            <summary className="small" style={{ cursor: "pointer", fontWeight: 600 }}>🔎 Join another event</summary>
            <div style={{ marginTop: 8 }}><FindEvents compact /></div>
          </details>
        </div>
      ) : (
        <div className="card">
          <h3>Find your event</h3>
          <p className="muted small" style={{ marginTop: 0 }}>Search by name, or paste the event's Luma link.</p>
          <FindEvents />
          <h3 style={{ marginTop: 18 }}>Have a code?</h3>
          <p className="muted small">Scan the QR code at the event, or type the event code.</p>
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) nav(`/e/${code.trim().toLowerCase()}`); }}>
            <input style={{ flex: 1, minWidth: 160 }} placeholder="Event code, e.g. smash" value={code} onChange={(e) => setCode(e.target.value)} />
            <button>Join</button>
          </form>
          <p className="small muted" style={{ marginBottom: 0 }}>Already joined on your phone? <Link to="/pair">Continue on this screen</Link></p>
        </div>
      )}
      <div className="legend" style={{ marginTop: 16 }}>
        <span><i style={{ background: ROLE_COLOR.hiring }} />Hiring</span>
        <span><i style={{ background: ROLE_COLOR.seeking }} />Looking for a job</span>
        <span><i style={{ background: ROLE_COLOR.networking }} />Networking</span>
      </div>
      <p className="small muted" style={{ marginTop: 24 }}>Hosting an event? <Link to="/host">Create it here</Link>.</p>
    </div>
  );
}
