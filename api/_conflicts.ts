import { db, fetchAll, manilaToday } from "./_lib.js";
import { hhmm, isFree, groupAvail, MAX_PER_DAY } from "./_scheduler.js";
import { notify } from "./_notify.js";

export interface Conflict { type: string; severity: "error" | "warning"; signature: string; message: string; period_id: string; schedule_ids: string[]; dept_ids: string[] }

const SEL = "id,period_id,section_id,room_id,proctor_id,exam_date,start_time,subject:subjects(code),room:rooms(name,capacity,building:buildings(code)),section:sections(name,year_level,student_count),program:programs(code,department_id),proctor:profiles(full_name)";
const lbl = (r: any) => `${r.program?.code} ${r.section?.year_level}${r.section?.name}`;
const rn = (r: any) => (r.room ? `${r.room.building?.code ? r.room.building.code + " " : ""}${r.room.name}` : "");
const dayOf = (r: any) => new Date(`${r.exam_date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const uniq = (a: string[]) => [...new Set(a)];

async function findConflicts(): Promise<Conflict[]> {
  const periods = await fetchAll(() => db.from("exam_periods").select("id,start_date,end_date").neq("status", "ended").order("id"));
  if (!periods.length) return [];
  const pm = new Map<string, any>(periods.map((p: any) => [p.id, p]));
  const [rows, avail, ps] = await Promise.all([
    fetchAll(() => db.from("schedules").select(SEL).in("period_id", periods.map((p: any) => p.id)).eq("status", "scheduled").not("exam_date", "is", null).gte("exam_date", manilaToday()).order("id")),
    fetchAll(() => db.from("availability").select("proctor_id,date,start_time,end_time").order("id")),
    fetchAll(() => db.from("proctor_subjects").select("proctor_id,subject_code").order("proctor_id").order("subject_code")),
  ]);
  const out: Conflict[] = [];
  const add = (type: string, severity: "error" | "warning", key: string, message: string, g: any[]) => out.push({
    type, severity, signature: `${type}|${key}`, message, period_id: g[0].period_id,
    schedule_ids: g.map((r) => r.id), dept_ids: uniq(g.map((r) => r.program?.department_id).filter(Boolean)),
  });
  const group = (key: (r: any) => string | null | false) => {
    const m = new Map<string, any[]>();
    for (const r of rows) { const k = key(r); if (k) (m.get(k) || m.set(k, []).get(k)!).push(r); }
    return m;
  };
  const slot = (r: any) => `${r.exam_date}|${hhmm(r.start_time)}`;
  for (const [k, g] of group((r) => r.room_id && `${r.room_id}|${slot(r)}`))
    if (new Set(g.map((r) => r.section_id)).size > 1) add("room", "error", k, `Room ${rn(g[0])} is used by ${uniq(g.map(lbl)).join(" and ")} on ${dayOf(g[0])} at ${hhmm(g[0].start_time)}`, g);
  for (const [k, g] of group((r) => r.proctor_id && `${r.proctor_id}|${slot(r)}`))
    if (g.length > 1) add("proctor", "error", k, `${g[0].proctor?.full_name} has two exams at ${hhmm(g[0].start_time)} on ${dayOf(g[0])}`, g);
  for (const [k, g] of group((r) => `${r.section_id}|${slot(r)}`))
    if (g.length > 1) add("section", "error", k, `${lbl(g[0])} has two exams at ${hhmm(g[0].start_time)} on ${dayOf(g[0])}`, g);
  for (const [k, g] of group((r) => r.proctor_id && `${r.proctor_id}|${r.exam_date}`))
    if (new Set(g.map((r) => r.section_id)).size > 1) add("proctor_day", "error", k, `${g[0].proctor?.full_name} is assigned to more than one section on ${dayOf(g[0])}`, g);
  for (const [k, g] of group((r) => `${r.section_id}|${r.exam_date}`))
    if (g.length > MAX_PER_DAY) add("max_day", "error", k, `${lbl(g[0])} has ${g.length} exams on ${dayOf(g[0])} (limit ${MAX_PER_DAY})`, g);
  const teach = new Map<string, Set<string>>();
  ps.forEach((r: any) => (teach.get(r.proctor_id) || teach.set(r.proctor_id, new Set()).get(r.proctor_id)!).add(r.subject_code));
  for (const [k, g] of group((r) => r.proctor_id && teach.get(r.proctor_id)?.has(r.subject?.code) ? `${r.proctor_id}|${r.section_id}|${r.exam_date}` : null))
    add("teaches", "error", k, `${g[0].proctor?.full_name} teaches a subject of ${lbl(g[0])} but is its proctor on ${dayOf(g[0])}`, g);
  const av = groupAvail(avail);
  for (const [k, g] of group((r) => {
    if (!r.proctor_id) return null;
    const p = pm.get(r.period_id);
    const mine = (av.get(r.proctor_id) || []).filter((a: any) => a.date >= p.start_date && a.date <= p.end_date);
    return mine.length && !isFree(mine, r.exam_date, hhmm(r.start_time)) ? `${r.proctor_id}|${r.section_id}|${r.exam_date}` : null;
  })) add("availability", "error", k, `${g[0].proctor?.full_name} is not available for ${lbl(g[0])} on ${dayOf(g[0])}`, g);
  for (const [k, g] of group((r) => { const p = pm.get(r.period_id); return r.exam_date < p.start_date || r.exam_date > p.end_date ? `${r.period_id}|${r.section_id}|${r.exam_date}` : null; }))
    add("outside", "error", k, `${lbl(g[0])} has an exam on ${dayOf(g[0])}, outside the exam period`, g);
  for (const [k, g] of group((r) => r.room && r.room.capacity < (r.section?.student_count || 0) ? `${r.room_id}|${r.section_id}|${r.exam_date}` : null))
    add("capacity", "warning", k, `${lbl(g[0])} (${g[0].section?.student_count} students) is in room ${rn(g[0])}, which holds ${g[0].room?.capacity}`, g);
  return out;
}

let cache: { t: number; items: Conflict[] } | null = null;
export async function checkConflicts(force = false): Promise<Conflict[]> {
  if (!force && cache && Date.now() - cache.t < 20000) return cache.items;
  const items = await findConflicts();
  const errs = items.filter((c) => c.severity === "error");
  const sigs = new Set(errs.map((c) => c.signature));
  let fresh: Conflict[] = [];
  if (errs.length) {
    const { data } = await db.from("conflict_alerts").upsert(errs.map((c) => ({ signature: c.signature })), { onConflict: "signature", ignoreDuplicates: true }).select("signature");
    const inserted = new Set((data || []).map((r: any) => r.signature));
    fresh = errs.filter((c) => inserted.has(c.signature));
  }
  if (fresh.length) {
    const mgrs = await fetchAll(() => db.from("profiles").select("id,role,department_id").in("role", ["admin", "head"]).eq("status", "active").order("id"));
    const notes: any[] = [];
    for (const m of mgrs) {
      const mine = fresh.filter((c) => m.role === "admin" || c.dept_ids.includes(m.department_id));
      if (mine.length) notes.push({ user_id: m.id, kind: "conflict", title: mine.length === 1 ? "Schedule conflict" : `${mine.length} schedule conflicts`, body: mine.slice(0, 3).map((c) => c.message).join(". ") + (mine.length > 3 ? `. …and ${mine.length - 3} more` : "") });
    }
    if (notes.length) await notify(notes);
  }
  const known = (await fetchAll(() => db.from("conflict_alerts").select("signature").order("signature"))).map((r: any) => r.signature);
  const stale = known.filter((s: string) => !sigs.has(s));
  for (let i = 0; i < stale.length; i += 100) await db.from("conflict_alerts").delete().in("signature", stale.slice(i, i + 100));
  cache = { t: Date.now(), items };
  return items;
}
