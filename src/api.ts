// Anonymous sign-in: a random id per device, stored in this browser only.
export function userToken(): string {
  let t = localStorage.getItem("lc_user");
  if (!t) {
    t = crypto.randomUUID();
    localStorage.setItem("lc_user", t);
  }
  return t;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${userToken()}` },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data as T;
}

export type Role = "hiring" | "seeking" | "networking";
export const ROLE_COLOR: Record<Role, string> = { hiring: "#e5484d", seeking: "#2f6fed", networking: "#1f9d55" };
export const ROLE_LABEL: Record<Role, string> = { hiring: "I'm hiring", seeking: "Looking for a job", networking: "Just networking" };

export type EventInfo = {
  id: string; code: string; name: string; luma_url: string | null; hashtag: string | null; ends_at: string;
  starts_at?: string | null; venue?: string | null; city?: string | null; cover_url?: string | null;
};
export type Participant = {
  id: string; role: Role; display_name: string | null; photo?: string | null;
  // from /events/:id/participants (the map): what this person shares with ME
  who?: string; joined_at?: string; linkedin_url?: string | null; job_ad?: string | null; links?: Link[];
};
export type JobAd = { id: string; event_id: string; participant_id: string; title: string; company: string | null; text: string };
export type Card = {
  who?: string; company?: string; top_interests?: string[]; looking_for?: string; job_ad?: string | null;
  in_common?: string[]; openers?: string[]; linkedin_note?: string;
};
export type Link = { kind: "colleague" | "school" | "goal" | "place" | "topic" | "language"; icon: string; label: string; detail: string };
export type Match = {
  id: string; to_id: string; rank: number; score: number | null; card: Card; met: boolean; follow_up: string | null; links?: Link[];
  to?: Participant & { linkedin_url: string | null };
};

export function currentEvent(): EventInfo | null {
  try { return JSON.parse(localStorage.getItem("lc_event") ?? "null"); } catch { return null; }
}
export function setCurrentEvent(e: EventInfo | null) {
  if (e) localStorage.setItem("lc_event", JSON.stringify(e));
  else localStorage.removeItem("lc_event");
}

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
}
