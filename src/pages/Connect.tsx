import { useState } from "react";
import { copy } from "../api";

/**
 * "Connect on LinkedIn": opens the person's own LinkedIn profile in a new tab.
 * LinkedIn cannot pre-fill its Connect note from outside, so a note (if there is one)
 * is copied in the same click and the user pastes it under Connect → Add a note.
 */
export default function ConnectButton({ url, note, small }: { url?: string | null; note?: string | null; small?: boolean }) {
  const [opened, setOpened] = useState(false);
  if (!url) return <span className="small muted" title="This person joined without a LinkedIn link">No LinkedIn shared</span>;
  return (
    <>
      <a className={`btn connect${small ? " small" : ""}`} href={url} target="_blank" rel="noreferrer"
        onClick={() => { if (note) copy(note); setOpened(true); }} title="Opens their LinkedIn profile">
        <span className="in">in</span> Connect{note ? " + copy note" : ""}
      </a>
      {opened && <p className="small muted connect-hint">
        {note ? <>Note copied. On LinkedIn press <b>Connect → Add a note</b> and paste (Ctrl+V).</> : <>On LinkedIn press <b>Connect</b>.</>}
      </p>}
    </>
  );
}
