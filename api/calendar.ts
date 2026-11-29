import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { authenticate, db, readCookie } from "./_lib.js";
import { config, requireConfig, SCOPE, connectCalendar, getLink, syncUser, disconnectCalendar } from "./_gcal.js";

const COOKIE = "accord_calendar_oauth";
const sign = (s: string) => createHmac("sha256", requireConfig().key).update(`calendar-state:${s}`).digest("base64url");
const equal = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
function stateCookie(res: VercelResponse, value: string, age: number) {
  const secure = new URL(requireConfig().redirectUri).protocol === "https:";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(value)}; Path=/api/calendar; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`);
}
function redirect(res: VercelResponse, result: string) {
  const url = new URL("/", requireConfig().redirectUri);
  url.searchParams.set("calendar", result);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Location", url.toString());
  return res.status(303).end();
}
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  // The Google redirect does not have an Accord Authorization header.
  // Authenticate it instead by matching signed, expiring state to the browser cookie.
  if (req.method === "GET" && (req.query.state || req.query.code || req.query.error)) {
    try {
      const raw = readCookie(req, COOKIE);
      stateCookie(res, "", 0);
      const [data, signature] = raw.split(".");
      if (!data || !signature || !equal(sign(data), signature)) return redirect(res, "failed");
      const state = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
      if (state.exp < Date.now() || !equal(String(req.query.state || ""), state.nonce)) return redirect(res, "failed");
      if (req.query.error || !req.query.code) return redirect(res, "cancelled");
      const profile = await db.from("profiles").select("id,status").eq("id", state.userId).maybeSingle();
      if (profile.error || profile.data?.status !== "active") return redirect(res, "failed");
      await connectCalendar(state.userId, String(req.query.code), state.verifier);
      try { await syncUser(state.userId, true); } catch (e: any) {
        console.error("Initial Calendar sync:", e?.message);
        return redirect(res, "connected_retry");
      }
      return redirect(res, "connected");
    } catch (e: any) {
      console.error("Calendar callback:", e?.message || "failed");
      if (!config().configured) return res.status(503).json({ error: "Calendar is not configured." });
      return redirect(res, "failed");
    }
  }
  const me = await authenticate(req, res);
  if (!me) return;
  try {
    if (req.method === "GET") {
      const link = await getLink(me.id);
      return res.json({
        configured: config().configured, connected: !!link, email: link?.google_email || null,
        last_sync_at: link?.last_sync_at || null,
        last_sync_error: link?.last_sync_error || null,
        needs_reconnect: !!link && !String(link.refresh_token).startsWith("v1:"),
      });
    }
    if (req.method !== "POST") return res.status(405).end();
    const action = req.body?.action;
    const c = requireConfig();
    if (action === "connect") {
      const nonce = randomBytes(32).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const payload = Buffer.from(JSON.stringify({ userId: me.id, nonce, verifier, exp: Date.now() + 10 * 60000 })).toString("base64url");
      stateCookie(res, `${payload}.${sign(payload)}`, 600);
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: `openid email ${SCOPE}`,
        access_type: "offline", prompt: "consent select_account", state: nonce, code_challenge: challenge, code_challenge_method: "S256" }).toString();
      return res.json({ url: url.toString() });
    }
    if (action === "sync") {
      if (!(await getLink(me.id))) return res.status(409).json({ error: "Connect Google Calendar first." });
      await syncUser(me.id, true);
      return res.json({ ok: true });
    }
    if (action === "disconnect" || action === "disconnect_keep") {
      await disconnectCalendar(me.id, action === "disconnect_keep");
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown Calendar action." });
  } catch (e: any) {
    console.error("Calendar API:", e?.message || "failed");
    return res.status(400).json({ error: e?.message || "Calendar request failed." });
  }
}
