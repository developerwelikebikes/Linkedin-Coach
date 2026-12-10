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
import Me from "./pages/Me";

export default function App() {
  const ev = currentEvent();
  return (
    <div className="app">
      <header className="top">
        <Link to="/" className="brand">LinkedIn <b>Coach</b></Link>
        {/* the 5 steps, in order */}
        <nav>
          <NavLink to="/me">Me</NavLink>
          <NavLink to="/" end>Event</NavLink>
          {ev && <NavLink to="/map">People</NavLink>}
          <NavLink to="/events">Events</NavLink>
          {ev && (<>
            <NavLink to="/post">Post</NavLink>
            <NavLink to="/coach">Coach</NavLink>
          </>)}
        </nav>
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
          <Route path="/me" element={<Me />} />
        </Routes>
      </main>
      <footer className="foot">Only your own profile, only after you agree. Event data is deleted 24 hours after the event; your saved profile stays until you delete it.</footer>
    </div>
  );
}
