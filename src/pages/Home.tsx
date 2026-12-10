import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { currentEvent } from "../api";
import { TypeCode } from "./Pair";
import FindEvents from "./FindEvents";
import { ProfileChip, useMyProfile } from "./Me";

// The whole journey on one page: 1 profile, 2 event, 3 people map, 4 more events, 5 post.
export default function Home() {
  const ev = currentEvent();
  const [profile] = useMyProfile();
  const [code, setCode] = useState("");
  const nav = useNavigate();
  const hasProfile = !!profile;

  return (
    <div>
      <h1>Visibility by intention.</h1>
      <p className="lead">A coach that makes your LinkedIn profile sharp and helps you meet the right people at events.</p>

      <figure className="pitchvideo">
        <video src="/talentroom-pitch-20s.mp4" poster="/talentroom-poster.jpg" controls playsInline preload="none" />
        <figcaption className="small muted">TalentRoom in 20 seconds</figcaption>
      </figure>

      <ol className="steps">
        <Step n={1} title="Your profile" done={hasProfile} active={!hasProfile}>
          {profile === undefined ? <p className="muted small">Loading…</p> : profile ? (<>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <ProfileChip p={profile} />
              <Link className="btn ghost small" to="/me">Edit</Link>
            </div>
            <p className="small" style={{ margin: "10px 0 0" }}>
              {profile.tips ? <>🧭 Profile fit {profile.tips.score_before} → {profile.tips.score_after}. <Link to="/me">See your tips</Link></>
                : <>🧭 <Link to="/me">Get tips</Link>: how to adapt your profile to what you want next.</>}
            </p>
          </>) : (<>
            <p className="muted small" style={{ marginTop: 0 }}>Paste your LinkedIn link once. No forms at every event.</p>
            <Link className="btn" to="/me">Set up my profile</Link>
          </>)}
        </Step>

        <Step n={2} title={ev ? "Your event" : "Find your event"} done={!!ev} active={hasProfile && !ev}>
          {ev ? (<>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>{ev.name}</b>
              <Link className="btn ghost small" to={`/e/${ev.code}`}>Change my answers</Link>
            </div>
            <details style={{ marginTop: 10 }}>
              <summary className="small" style={{ cursor: "pointer", fontWeight: 600 }}>🔎 Join another event</summary>
              <div style={{ marginTop: 8 }}><FindEvents compact /></div>
            </details>
          </>) : (<>
            <p className="muted small" style={{ marginTop: 0 }}>Search by name or paste the Luma link. At the venue? Scan the QR code with your phone camera.</p>
            <FindEvents compact />
            <form className="row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); if (code.trim()) nav(`/e/${code.trim().toLowerCase()}`); }}>
              <input style={{ flex: 1, minWidth: 140 }} placeholder="Or type the event code, e.g. smash" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="ghost">Go</button>
            </form>
          </>)}
        </Step>

        <Step n={3} title="Map of your connections" done={false} active={!!ev} locked={!ev}>
          <p className="muted small" style={{ marginTop: 0 }}>Who is here, your best 5, and what connects you: 🚲 e-bikes, 🏢 a company, 🎓 a school…</p>
          {ev && <Link className="btn" to="/map">Open the map</Link>}
        </Step>

        <Step n={4} title="More events for you" done={false} active={hasProfile} locked={!hasProfile}>
          <p className="muted small" style={{ marginTop: 0 }}>Real upcoming events, picked from your profile for what you want to learn and who you want to meet.</p>
          {hasProfile && <Link className="btn ghost" to="/events">See events</Link>}
        </Step>

        <Step n={5} title="Post about it" done={false} active={!!ev} locked={!ev}>
          <p className="muted small" style={{ marginTop: 0 }}>A LinkedIn post that you are going, and follow-ups to the people you met.</p>
          {ev && <div className="row"><Link className="btn ghost" to="/post">Write my post</Link><Link className="btn ghost" to="/follow-up">Follow-ups</Link></div>}
        </Step>
      </ol>

      <div className="card organizer">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h3 style={{ margin: 0 }}>🎤 Organizing an event?</h3>
            <p className="small muted" style={{ margin: "4px 0 0" }}>Create it from your Luma link, show the QR code on the screen and watch people join live.</p>
          </div>
          <Link className="btn" to="/host">Create my event</Link>
        </div>
      </div>

      <div className="card soft small">
        {ev ? (<>
          <b>💻 Continue on your PC:</b> open <b>{location.host}/pair</b> there and scan its QR with this phone, or type its code:
          <div style={{ marginTop: 8 }}><TypeCode /></div>
        </>) : (<>Already set up on your phone? <Link to="/pair">Continue on this screen</Link></>)}
      </div>
    </div>
  );
}

function Step({ n, title, done, active, locked, children }: { n: number; title: string; done: boolean; active: boolean; locked?: boolean; children: React.ReactNode }) {
  return (
    <li className={`step${done ? " done" : ""}${active ? " active" : ""}${locked ? " locked" : ""}`}>
      <span className="stepnum">{done ? "✓" : n}</span>
      <div className="stepbody">
        <h3>{title}</h3>
        {children}
      </div>
    </li>
  );
}
