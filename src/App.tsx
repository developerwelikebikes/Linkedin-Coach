import { NavLink, Route, Routes, Link } from "react-router-dom";
import { currentEvent } from "./api";
import Host from "./pages/Host";
import Join from "./pages/Join";
import Home from "./pages/Home";
import Coach from "./pages/Coach";
import MapPage from "./pages/MapPage";
import Post from "./pages/Post";
import FollowUp from "./pages/FollowUp";
import Events from "./pages/Events";
import Pair from "./pages/Pair";

export default function App() {
  const ev = currentEvent();
  return (
    <div className="app">
      <header className="top">
        <Link to="/" className="brand">LinkedIn <b>Coach</b></Link>
        {ev && (
          <nav>
            <NavLink to="/coach">Profile</NavLink>
            <NavLink to="/map">People</NavLink>
            <NavLink to="/events">Events</NavLink>
            <NavLink to="/post">Post</NavLink>
            <NavLink to="/follow-up">Follow-up</NavLink>
          </nav>
        )}
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/host" element={<Host />} />
          <Route path="/e/:code" element={<Join />} />
          <Route path="/coach" element={<Coach />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/post" element={<Post />} />
          <Route path="/follow-up" element={<FollowUp />} />
          <Route path="/events" element={<Events />} />
          <Route path="/pair" element={<Pair />} />
        </Routes>
      </main>
      <footer className="foot">Only your own profile, only after you agree. Everything is deleted 24 hours after the event.</footer>
    </div>
  );
}
