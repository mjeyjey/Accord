import type { VercelRequest, VercelResponse } from "@vercel/node";
import { db, authenticate } from "./_lib.js";
import { syncProctor, accessToken, disconnect } from "./_gcal.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const me = await authenticate(req, res); if (!me) return;
  try {
    if (req.method === "GET") {
      const { data } = await db.from("calendar_links").select("google_email").eq("user_id", me.id).maybeSingle();
      return res.json({ configured: !!process.env.GOOGLE_CLIENT_ID, connected: !!data, email: data?.google_email || null });
    }
    if (req.method !== "POST") return res.status(405).end();
    const b: any = req.body || {};
    if (b.action === "connect") {
      const token = String(b.refresh_token || ""); if (!token) return res.status(400).json({ error: "Google did not return a calendar token. Try connecting again." });
      await db.from("calendar_links").upsert({ user_id: me.id, refresh_token: token, google_email: b.google_email ? String(b.google_email) : null, connected_at: new Date().toISOString() });
      const access = await accessToken(me.id);
      const ok = access && (await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1", { headers: { Authorization: `Bearer ${access}` } })).ok;
      if (!ok) { await db.from("calendar_links").delete().eq("user_id", me.id); return res.status(400).json({ error: "Calendar access was not granted. On the Google screen, tick the box that lets Accord see and edit calendar events." }); }
      await syncProctor(me.id); return res.json({ ok: true });
    }
    if (b.action === "sync") { await syncProctor(me.id); return res.json({ ok: true }); }
    if (b.action === "disconnect") { await disconnect(me.id); return res.json({ ok: true }); }
    return res.status(400).json({ error: "Unknown action" });
  } catch (e: any) { return res.status(400).json({ error: e?.message || "Server error" }); }
}
