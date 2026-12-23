import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { db, fetchAll, manilaToday, sha256 } from "./_lib.js";

export const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export function config() {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || "";
  const key = Buffer.from(process.env.GOOGLE_CALENDAR_TOKEN_KEY || "", "base64");
  return { clientId, clientSecret, redirectUri, key,
    configured: !!(clientId && clientSecret && redirectUri && key.length === 32) };
}
export function requireConfig() {
  const c = config();
  if (!c.configured) throw new Error("Google Calendar is not configured on the server.");
  return c;
}
function encrypt(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", requireConfig().key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${ciphertext.toString("base64url")}`;
}
function decrypt(value: string) {
  if (!value.startsWith("v1:")) throw new Error("Reconnect Google Calendar to upgrade your existing connection.");
  const [, iv, tag, data] = value.split(":");
  const decipher = createDecipheriv("aes-256-gcm", requireConfig().key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
async function tokenRequest(params: Record<string, string>) {
  const c = requireConfig();
  const r = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }), signal: AbortSignal.timeout(15000) });
  const t: any = await r.json();
  if (!r.ok || !t.access_token) throw new Error(t.error === "invalid_grant" ? "Google Calendar authorization expired or was revoked. Reconnect it in Settings." : "Google authorization failed. Check the OAuth configuration.");
  return t;
}
async function accessToken(link: any) {
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(link.refresh_token) });
  return String(t.access_token);
}
export async function getLink(userId: string) {
  const { data, error } = await db.from("calendar_links").select("user_id,google_email,refresh_token,last_sync_at,last_sync_error").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data;
}
export async function connectCalendar(userId: string, code: string, verifier: string) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: requireConfig().redirectUri });
  if (!String(t.scope || "").split(/\s+/).some((s) => s === SCOPE || s === "https://www.googleapis.com/auth/calendar"))
    throw new Error("Calendar permission was not granted.");
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15000) });
  const google: any = await info.json();
  if (!info.ok || !google.email || !google.email_verified) throw new Error("Could not verify the Google account.");
  const email = String(google.email).toLowerCase();
  const previous = await getLink(userId);
  if (previous && (!previous.google_email || previous.google_email.toLowerCase() !== email))
    throw new Error("Disconnect the existing Google account before connecting a different account.");
  if (!t.refresh_token && (!previous || !previous.refresh_token.startsWith("v1:"))) throw new Error("Google did not return offline access. Reconnect and grant consent.");
  const refreshToken = t.refresh_token ? encrypt(String(t.refresh_token)) : previous!.refresh_token;
  const { error } = await db.from("calendar_links").upsert({ user_id: userId, google_email: email, refresh_token: refreshToken, connected_at: new Date().toISOString(), last_sync_at: null, last_sync_error: null });
  if (error) throw error;
}

async function request(token: string, method: string, id?: string, body?: any) {
  const r = await fetch(id ? `${BASE}/${encodeURIComponent(id)}` : BASE, {
    method, signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return r;
}
function check(r: Response) {
  if (!r.ok) throw new Error(`Google Calendar request failed (${r.status}). Try Sync now or reconnect.`);
}
const time = (value: string) => String(value).slice(0, 5);
const dateTime = (date: string, value: string) => ({ dateTime: `${date}T${time(value)}:00+08:00`, timeZone: "Asia/Manila" });
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const startKey = (r: any) => `${r.exam_date}T${time(r.start_time)}`;
type Desired = { key: string; examDate: string; body: any };

async function desiredEvents(user: any): Promise<Desired[]> {
  const today = manilaToday();
  if (user.role !== "proctor") {
    const periods = await fetchAll(() => db.from("exam_periods").select("id,name,start_date,end_date,program_ids,status").in("status", ["generated", "approved"]).gte("end_date", today).order("id"));
    let scoped = periods;
    if (user.role === "head") {
      if (!user.department_id) return [];
      const programs = await fetchAll(() => db.from("programs").select("id").eq("department_id", user.department_id).order("id"));
      const ids = new Set(programs.map((p) => p.id));
      scoped = periods.filter((p) => (p.program_ids || []).some((id: string) => ids.has(id)));
    }
    return scoped.map((p) => ({ key: `period:${p.id}`, examDate: p.end_date, body: {
      summary: `Accord: ${p.name}${p.status === "generated" ? " (Pending approval)" : ""}`,
      description: "La Concepcion College exam period. Open Accord for the full schedule.",
      start: { date: p.start_date }, end: { date: nextDay(p.end_date) }, status: p.status === "approved" ? "confirmed" : "tentative",
    } }));
  }
  const rows = await fetchAll(() => db.from("schedules").select("id,period_id,section_id,subject_id,room_id,exam_date,start_time,end_time,section:sections(name,year_level),subject:subjects(code,title),room:rooms(name,floor,building:buildings(code,name)),program:programs(code),period:exam_periods(name,status)")
    .eq("proctor_id", user.id).eq("status", "scheduled").gte("exam_date", today).order("exam_date").order("start_time").order("id"));
  const groups = new Map<string, any[][]>();
  for (const r of rows) {
    if (!r.exam_date || !r.start_time || !r.end_time || !["generated", "approved"].includes(r.period?.status)) continue;
    // A room change or a gap (for example lunch) starts a new event.
    const key = `${r.period_id}|${r.section_id}|${r.exam_date}|${r.room_id || "none"}`;
    const blocks = groups.get(key) || [];
    const last = blocks[blocks.length - 1];
    if (last && time(last[last.length - 1].end_time) === time(r.start_time)) last.push(r);
    else blocks.push([r]);
    groups.set(key, blocks);
  }
  return [...groups.values()].flat().map((g) => {
    const f = g[0], last = g[g.length - 1];
    const section = `${f.program?.code || ""} ${f.section?.year_level || ""}${f.section?.name || ""}`.trim();
    // Subject membership is stable when a block is moved to another day/time/room.
    const key = `block:${f.period_id}:${f.section_id}:${g.map((r) => r.subject_id).sort().join(":")}`;
    const approved = f.period?.status === "approved";
    return { key, examDate: f.exam_date, body: {
      summary: `Accord: ${section} exam duty${approved ? "" : " (Pending approval)"}`,
      description: [f.period?.name, `Section: ${section}`, ...g.map((r) => `${time(r.start_time)}-${time(r.end_time)} ${r.subject?.code || ""} ${r.subject?.title || ""}`)].join("\n"),
      location: f.room ? `${f.room.building?.code ? f.room.building.code + ", " : ""}Room ${f.room.name}, ${f.room.floor} Floor, La Concepcion College` : "Room TBA",
      start: dateTime(f.exam_date, f.start_time), end: dateTime(f.exam_date, last.end_time), status: approved ? "confirmed" : "tentative",
      reminders: { useDefault: true },
    } };
  });
}
async function saveMapping(userId: string, item: Desired, eventId: string, hash: string) {
  const { error } = await db.from("calendar_events").upsert({ user_id: userId, block_key: item.key, event_id: eventId, hash, exam_date: item.examDate });
  if (error) throw error;
}
async function putEvent(token: string, userId: string, item: Desired, old: any, force: boolean) {
  const body = { ...item.body, extendedProperties: { private: { accord: "1", user: userId, block: sha256(item.key) } } };
  const hash = sha256(JSON.stringify(body));
  if (!force && old?.hash === hash) return;
  let id = old?.event_id || randomUUID().replace(/-/g, "");
  if (!old) {
    // Reserve the ID first: a retry after an interrupted API call reuses this ID.
    const { error } = await db.from("calendar_events").insert({ user_id: userId, block_key: item.key, event_id: id, hash: "", exam_date: item.examDate });
    if (error?.code === "23505") {
      const existing = await db.from("calendar_events").select("*").eq("user_id", userId).eq("block_key", item.key).single();
      if (existing.error) throw existing.error;
      id = existing.data.event_id;
    } else if (error) throw error;
  }
  const current = await request(token, "GET", id);
  if (current.ok) {
    const event: any = await current.json();
    if (event.status !== "cancelled") {
      const marker = event.extendedProperties?.private;
      if (marker?.accord !== "1" || marker?.user !== userId || marker?.block !== sha256(item.key))
        throw new Error("Existing calendar mapping does not belong to this Accord block. Review the mapping before retrying.");
      check(await request(token, "PATCH", id, body));
      await saveMapping(userId, item, id, hash);
      return;
    }
    // A manually deleted event can have a tombstone; reserve a fresh ID.
    id = randomUUID().replace(/-/g, "");
    await saveMapping(userId, item, id, "");
  } else if (![404, 410].includes(current.status)) check(current);
  let result = await request(token, "POST", undefined, { id, ...body });
  if (result.status === 409) {
    const existing = await request(token, "GET", id);
    const event: any = existing.ok ? await existing.json() : null;
    if (event && event.status !== "cancelled") {
      const marker = event.extendedProperties?.private;
      if (marker?.accord !== "1" || marker?.user !== userId || marker?.block !== sha256(item.key))
        throw new Error("Calendar event ID conflict. Review the mapping before retrying.");
      result = await request(token, "PATCH", id, body);
    } else {
      if (!existing.ok && ![404, 410].includes(existing.status)) check(existing);
      id = randomUUID().replace(/-/g, "");
      await saveMapping(userId, item, id, "");
      result = await request(token, "POST", undefined, { id, ...body });
    }
  }
  check(result);
  await saveMapping(userId, item, id, hash);
}
async function removeEvent(token: string, userId: string, row: any) {
  const current = await request(token, "GET", row.event_id);
  if (current.ok) {
    const event: any = await current.json();
    if (event.status !== "cancelled") {
      const marker = event.extendedProperties?.private;
      if (marker?.accord !== "1" || marker?.user !== userId || marker?.block !== sha256(row.block_key))
        throw new Error("An existing event is not marked as an Accord event. Review the old mapping before deleting it.");
      const r = await request(token, "DELETE", row.event_id);
      if (![404, 410].includes(r.status)) check(r);
    }
  } else if (![404, 410].includes(current.status)) check(current);
  const { error } = await db.from("calendar_events").delete().eq("user_id", userId).eq("block_key", row.block_key);
  if (error) throw error;
}
// Serializes concurrent calls for the same user in this Node process. For multiple
// serverless instances, use a durable queue/DB lock before scaling up.
const running = new Map<string, Promise<void>>();
export async function syncUser(userId: string, force = false): Promise<void> {
  if (!config().configured) return;
  const previous = running.get(userId) || Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const link = await getLink(userId);
    if (!link) return;
    const { data: user, error } = await db.from("profiles").select("id,role,status,department_id").eq("id", userId).maybeSingle();
    if (error) throw error;
    if (!user || user.status !== "active") return;
    try {
      const desired = await desiredEvents(user);
      const old = await fetchAll(() => db.from("calendar_events").select("*").eq("user_id", userId).order("block_key"));
      const map = new Map(old.map((r) => [r.block_key, r]));
      const keys = new Set(desired.map((r) => r.key));
      const stale = old.filter((r) => r.exam_date >= manilaToday() && !keys.has(r.block_key));
      if (force || stale.length || desired.length) {
        const token = await accessToken(link);
        for (const item of desired) await putEvent(token, userId, item, map.get(item.key), force);
        for (const row of stale) await removeEvent(token, userId, row);
      }
      const { error: saveError } = await db.from("calendar_links").update({ last_sync_at: new Date().toISOString(), last_sync_error: null }).eq("user_id", userId);
      if (saveError) throw saveError;
    } catch (error) {
      await db.from("calendar_links").update({ last_sync_error: "Calendar sync failed. Try Sync now or Reconnect in Settings." }).eq("user_id", userId);
      throw error;
    }
  });
  running.set(userId, task);
  try { await task; } finally { if (running.get(userId) === task) running.delete(userId); }
}
export async function syncProctors(ids: (string | null | undefined)[]) {
  if (!config().configured) return;
  const users = [...new Set(ids.filter((id): id is string => !!id))];
  for (let i = 0; i < users.length; i += 3) {
    const result = await Promise.allSettled(users.slice(i, i + 3).map((id) => syncUser(id)));
    result.forEach((r) => { if (r.status === "rejected") console.error("Accord calendar sync failed:", r.reason?.message || "unknown error"); });
  }
}
export async function syncAllLinked() {
  if (!config().configured) return;
  const links = await fetchAll(() => db.from("calendar_links").select("user_id").order("user_id"));
  await syncProctors(links.map((r) => r.user_id));
}
export async function disconnectCalendar(userId: string, keepEvents = false) {
  const link = await getLink(userId);
  if (!link) return;
  // Remove only future Accord-created events; never delete unrelated events or past history.
  const rows = await fetchAll(() => db.from("calendar_events").select("*").eq("user_id", userId).gte("exam_date", manilaToday()).order("block_key"));
  if (rows.length && !keepEvents) {
    const token = await accessToken(link);
    for (const row of rows) await removeEvent(token, userId, row);
  }
  const { error } = await db.from("calendar_events").delete().eq("user_id", userId);
  if (error) throw error;
  const { error: e } = await db.from("calendar_links").delete().eq("user_id", userId);
  if (e) throw e;
}


