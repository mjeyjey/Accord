import { db, fetchAll, manilaToday } from "./_lib.js";
import { hhmm } from "./_scheduler.js";

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export async function accessToken(userId: string): Promise<string | null> {
  const { data: link } = await db.from("calendar_links").select("refresh_token").eq("user_id", userId).maybeSingle();
  if (!link) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, refresh_token: link.refresh_token, grant_type: "refresh_token" }) });
  const j: any = await r.json().catch(() => ({}));
  if (r.ok) return j.access_token;
  if (j.error === "invalid_grant") {
    await db.from("calendar_links").delete().eq("user_id", userId);
    await db.from("notifications").insert({ user_id: userId, kind: "info", title: "Google Calendar disconnected", body: "Reconnect it in Settings > Calendar." });
  }
  return null;
}

const gfetch = (token: string, path: string, method: string, body?: unknown) => fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

async function desired(userId: string) {
  const rows = await fetchAll(() => db.from("schedules").select("id,section_id,exam_date,start_time,end_time,room:rooms(name,floor),section:sections(name,year_level),subject:subjects(code),program:programs(code),period:exam_periods(name,status)").eq("proctor_id", userId).eq("status", "scheduled").not("exam_date", "is", null).gte("exam_date", manilaToday()).order("exam_date").order("start_time").order("id"));
  const groups = new Map<string, any[]>();
  for (const r of rows) { if (r.period?.status !== "approved") continue; const k = `${r.section_id}|${r.exam_date}`; (groups.get(k) || groups.set(k, []).get(k)!).push(r); }
  const out = new Map<string, { date: string; body: any; hash: string }>();
  for (const [k, g] of groups) {
    const f = g[0], last = g[g.length - 1];
    const body = { summary: `Proctor: ${f.program?.code} ${f.section?.year_level}${f.section?.name}`, location: f.room ? `Room ${f.room.name}, ${f.room.floor === "Ground" ? "Ground Floor" : f.room.floor + " Floor"}` : "Room to be announced", description: `${f.period?.name}\nSubjects: ${g.map((r) => r.subject?.code).join(", ")}\n\nAdded by Accord`, start: { dateTime: `${f.exam_date}T${hhmm(f.start_time)}:00`, timeZone: "Asia/Manila" }, end: { dateTime: `${f.exam_date}T${hhmm(last.end_time)}:00`, timeZone: "Asia/Manila" }, reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 60 }, { method: "popup", minutes: 1440 }] } };
    out.set(k, { date: f.exam_date, body, hash: JSON.stringify(body) });
  }
  return out;
}

async function desiredPeriods(profile: any) {
  const out = new Map<string, { date: string; body: any; hash: string }>();
  const rows = await fetchAll(() => db.from("exam_periods").select("*").neq("status", "ended").order("id"));
  const programs = await fetchAll(() => db.from("programs").select("id,department_id").order("id"));
  const deptPrograms = new Set(programs.filter((p: any) => p.department_id === profile.department_id).map((p: any) => p.id));
  const programDept = new Map(programs.map((p: any) => [p.id, p.department_id]));
  const plusDay = (date: string) => new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10);
  for (const p of rows) {
    if (profile.role === "admin") {
      if (p.status !== "approved") continue;
    } else {
      if (!profile.department_id || !(p.program_ids || []).some((id: string) => deptPrograms.has(id))) continue;
      if (p.status !== "approved" && !(p.dept_approvals || []).includes(profile.department_id)) continue;
    }
    const body = {
      summary: `Exam period: ${p.name}`,
      description: "Added by Accord",
      start: { date: p.start_date },
      end: { date: plusDay(p.end_date) },
    };
    const departments = profile.role === "head"
      ? [profile.department_id]
      : [...new Set((p.program_ids || []).map((id: string) => programDept.get(id)).filter(Boolean))].sort();
    const hash = JSON.stringify({ name: p.name, start_date: p.start_date, end_date: p.end_date, departments });
    out.set(`period:${p.id}`, { date: p.start_date, body, hash });
  }
  return out;
}

async function syncEvents(userId: string, want: Map<string, { date: string; body: any; hash: string }>) {
  const token = await accessToken(userId); if (!token) return;
  const { data: have } = await db.from("calendar_events").select("*").eq("user_id", userId);
  const haveBy = new Map<string, any>((have || []).map((e: any) => [e.block_key, e]));
  const today = manilaToday();
  for (const [key, w] of want) {
    const e = haveBy.get(key); if (e && e.hash === w.hash) continue;
    if (e) { const r = await gfetch(token, `/${e.event_id}`, "PATCH", w.body); if (r.ok) { await db.from("calendar_events").update({ hash: w.hash, exam_date: w.date }).eq("user_id", userId).eq("block_key", key); continue; } if (r.status !== 404 && r.status !== 410) continue; }
    const r = await gfetch(token, "", "POST", w.body);
    if (r.ok) { const j: any = await r.json(); await db.from("calendar_events").upsert({ user_id: userId, block_key: key, event_id: j.id, hash: w.hash, exam_date: w.date }); }
  }
  for (const e of have || []) {
    if (want.has(e.block_key) || (!e.block_key.startsWith("period:") && e.exam_date < today)) continue;
    const r = await gfetch(token, `/${e.event_id}`, "DELETE");
    if (r.ok || r.status === 404 || r.status === 410) await db.from("calendar_events").delete().eq("user_id", userId).eq("block_key", e.block_key);
  }
}

export async function syncProctor(userId: string) {
  await syncEvents(userId, await desired(userId));
}

export async function syncUser(userId: string) {
  const { data: profile } = await db.from("profiles").select("id,role,department_id").eq("id", userId).maybeSingle();
  if (!profile) return;
  if (profile.role === "proctor") return syncProctor(userId);
  if (profile.role === "admin" || profile.role === "head")
    await syncEvents(userId, await desiredPeriods(profile));
}

export async function syncProctors(ids: (string | null | undefined)[]) {
  const uniq = [...new Set(ids.filter(Boolean) as string[])]; if (!uniq.length) return;
  const { data } = await db.from("calendar_links").select("user_id").in("user_id", uniq);
  await Promise.allSettled((data || []).map((l: any) => syncProctor(l.user_id)));
}
export async function syncAllLinked() {
  const { data } = await db.from("calendar_links").select("user_id"); const ids = (data || []).map((l: any) => l.user_id as string);
  for (let i = 0; i < ids.length; i += 5) await Promise.allSettled(ids.slice(i, i + 5).map((id) => syncUser(id)));
}
export async function disconnect(userId: string) {
  const token = await accessToken(userId); const { data } = await db.from("calendar_events").select("event_id,exam_date").eq("user_id", userId);
  if (token) for (const e of data || []) if (e.exam_date >= manilaToday()) await gfetch(token, `/${e.event_id}`, "DELETE").catch(() => {});
  await db.from("calendar_events").delete().eq("user_id", userId); await db.from("calendar_links").delete().eq("user_id", userId);
}
