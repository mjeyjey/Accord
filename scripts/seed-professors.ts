/// <reference types="node" />

// Replaces the demo proctors (@exam.test) with the real professors from Professors_Subjects_Sections.xlsx
// and gives each professor their assigned subjects (proctor_subjects).
//
// Setup : copy Professors_Subjects_Sections.xlsx into the scripts/ folder
// Preview (no database changes):  DRY_RUN=1 npx tsx scripts/seed-professors.ts
// Real run (PowerShell):          $env:PROFESSOR_PASSWORD="YourPassword"; npx tsx scripts/seed-professors.ts
// Safe to run again.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { createClient } from '@supabase/supabase-js';
import { CURRICULUM, parse } from './curriculum';

const FILE = process.env.PROFESSORS_XLSX || path.join('scripts', 'Professors_Subjects_Sections.xlsx');
const DOMAIN = process.env.PROFESSOR_EMAIL_DOMAIN || 'prof.test';   // test emails: first.last@prof.test
const PASSWORD = process.env.PROFESSOR_PASSWORD;
const DRY = !!process.env.DRY_RUN;
const REMOVE_ALL_EXAM_TEST = !!process.env.REMOVE_ALL_EXAM_TEST;   // also remove @exam.test admin/head accounts (off by default)
const SEED_AVAILABILITY = !!process.env.SEED_AVAILABILITY;         // give every professor availability for the dates below
const DATES = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];

// ---- spreadsheet department -> departments.code in the database
const SHEET_DEPT: Record<string, string> = {
  BSHM: 'BSHM', BSA: 'BSA', BSAIS: 'BSAIS', BSBA: 'BSBA', BSCE: 'BSCE', BSCRIM: 'BSCRIM', BSIS: 'BSIS', BSPSYCH: 'BSPSYCH',
  BSED: 'EDUC', BEED: 'EDUC', BPE: 'EDUC', ABENGLISH: 'CAD',
};
// ---- section prefix (BSED-ENG3B -> BSED) -> departments.code. Used for "General Education" professors.
const SECTION_DEPT: Record<string, string> = {
  BSHM: 'BSHM', BSA: 'BSA', BSAIS: 'BSAIS', BSBA: 'BSBA', BSCE: 'BSCE', BSCRIM: 'BSCRIM', BSIS: 'BSIS', BSPSYCH: 'BSPSYCH',
  BSED: 'EDUC', BEED: 'EDUC', BPE: 'EDUC', EDUC: 'EDUC', ABENG: 'CAD', ABENGLISH: 'CAD',
};

// ---- subject codes: the sheet writes "ACCT102", the database has "ACCT 102". Match ignoring spaces/punctuation.
const norm = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
const canon = new Map<string, string>();
for (const terms of Object.values(CURRICULUM))
  for (const list of Object.values(terms))
    for (const e of list) { const { code } = parse(e); canon.set(norm(code), code); }

const GE: Record<string, string> = {
  GE1: 'MST 1', GE2: 'AH 1', GE3: 'SSP 1', GE4: 'SSP 2', GE5: 'SSP 4', GE6: 'MST 2', GE7: 'AH 2', GE8: 'SSP 3', GE9: 'RIZAL',
};
const unmatched = new Map<string, string>();
function resolveCode(raw: string, title: string): string {
  const n = norm(raw);
  if (GE[n]) return GE[n];
  let m = n.match(/^PATHFIT(\d)/); if (m) return `PE ${m[1]}`;
  m = n.match(/^NSTP.*?(\d)$/);    if (m) return `NSTP ${m[1]}`;
  m = n.match(/^ELEC(\d)/);        if (m) return `ELEC ${m[1]}`;
  const hit = canon.get(n);
  if (hit) return hit;
  unmatched.set(raw, title);       // not in the curriculum (internships, course audits...) - kept as written in the sheet
  return raw;
}

const secBase = (s: string) => (s.toUpperCase().match(/^[A-Z]+/) || [''])[0];

function readProfessors() {
  const wb = XLSX.read(fs.readFileSync(FILE));
  const rows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
  const out: { raw: string; sheetDept: string; subjects: Map<string, string>; sections: string[] }[] = [];
  let cur: (typeof out)[number] | null = null;
  for (const r of rows.slice(1)) {
    const [num, prof, code, desc, secs, dept] = r;
    if (typeof num === 'number' && prof) {
      cur = { raw: String(prof).trim(), sheetDept: String(dept || ''), subjects: new Map(), sections: [] };
      out.push(cur);
    }
    if (!cur || !code) continue;
    cur.subjects.set(resolveCode(String(code).trim(), String(desc || '')), String(desc || ''));
    String(secs || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => cur!.sections.push(s));
  }
  return out;
}

const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const slug = (s: string) => strip(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function person(raw: string) {
  const i = raw.indexOf(',');
  const last = raw.slice(0, i).trim();
  const rest = raw.slice(i + 1).trim();
  const toks = rest.split(/\s+/);
  const first = /^ma\.?$/i.test(toks[0]) && toks[1] ? toks[0] + toks[1] : toks[0];     // "Ma. Cecilia" -> macecilia
  const lastKey = last.replace(/\b(jr|sr|ii|iii|iv)\b\.?/gi, '');
  return { full: `${rest} ${last}`.replace(/\s+/g, ' '), emailKey: `${slug(first)}.${slug(lastKey)}` };
}

const ok = (r: { error: any }, what: string) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); };
const chunk = <T,>(a: T[], n = 400) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function main() {
  if (!fs.existsSync(FILE)) throw new Error(`Spreadsheet not found: ${FILE}`);
  const profs = readProfessors();

  // names + unique test emails
  const used = new Set<string>();
  const people = profs.map((p) => {
    const { full, emailKey } = person(p.raw);
    let email = `${emailKey}@${DOMAIN}`, k = 2;
    while (used.has(email)) email = `${emailKey}${k++}@${DOMAIN}`;
    used.add(email);
    // department: sheet department, or (General Education) the department of most of their sections
    let dept = SHEET_DEPT[p.sheetDept];
    if (!dept) {
      const count = new Map<string, number>();
      p.sections.forEach((s) => { const d = SECTION_DEPT[secBase(s)]; if (d) count.set(d, (count.get(d) || 0) + 1); });
      dept = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    }
    return { ...p, full, email, dept };
  });

  console.log(`Professors in sheet: ${people.length}`);
  console.log(`Subject assignments: ${people.reduce((n, p) => n + p.subjects.size, 0)}`);
  console.log('By department:', Object.fromEntries([...people.reduce((m, p) => m.set(p.dept || '(none)', (m.get(p.dept || '(none)') || 0) + 1), new Map<string, number>())]));
  console.log('Codes kept as written in the sheet (not in the curriculum):', Object.fromEntries(unmatched));
  if (DRY) {
    people.slice(0, 8).forEach((p) => console.log(p.full, '|', p.email, '|', p.dept, '|', [...p.subjects.keys()].join(', ')));
    console.log('DRY_RUN: nothing was changed.');
    return;
  }
  if (!PASSWORD) throw new Error('Set PROFESSOR_PASSWORD before running this seed script');

  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: deps } = await db.from('departments').select('id,code');
  const depId = new Map((deps || []).map((d: any) => [d.code, d.id]));

  // 1. Remove the demo accounts and everything that points at them
  const { data: old } = await db.from('profiles').select('id,email,role').like('email', '%@exam.test');
  const victims = (old || []).filter((p: any) => REMOVE_ALL_EXAM_TEST || p.role === 'proctor');
  const kept = (old || []).filter((p: any) => !victims.includes(p));
  if (victims.length) {
    const ids = victims.map((v: any) => v.id);
    const list = ids.join(',');
    ok(await db.from('schedules').update({ proctor_id: null }).in('proctor_id', ids), 'schedules');
    ok(await db.from('special_exams').update({ proctor_id: null }).in('proctor_id', ids), 'special_exams proctor');
    ok(await db.from('special_exams').update({ created_by: null }).in('created_by', ids), 'special_exams creator');
    ok(await db.from('audit_log').update({ user_id: null }).in('user_id', ids), 'audit_log');
    ok(await db.from('trash').update({ deleted_by: null }).in('deleted_by', ids), 'trash');
    ok(await db.from('bulletins').update({ created_by: null }).in('created_by', ids), 'bulletins');
    ok(await db.from('assistant_feedback').update({ user_id: null }).in('user_id', ids), 'assistant_feedback');
    ok(await db.from('availability').delete().in('proctor_id', ids), 'availability');
    ok(await db.from('proctor_subjects').delete().in('proctor_id', ids), 'proctor_subjects');
    ok(await db.from('notifications').delete().in('user_id', ids), 'notifications');
    ok(await db.from('chat_messages').delete().or(`sender_id.in.(${list}),recipient_id.in.(${list})`), 'chat');
    ok(await db.from('trusted_devices').delete().in('user_id', ids), 'trusted_devices');
    ok(await db.from('otp_sessions').delete().in('user_id', ids), 'otp_sessions');
    ok(await db.from('otp_codes').delete().in('email', victims.map((v: any) => v.email)), 'otp_codes');
    ok(await db.from('calendar_events').delete().in('user_id', ids), 'calendar_events');
    ok(await db.from('calendar_links').delete().in('user_id', ids), 'calendar_links');
    ok(await db.from('profiles').delete().in('id', ids), 'profiles');
    for (const v of victims as any[]) {
      const r = await db.auth.admin.deleteUser(v.id);
      if (r.error) throw new Error(`deleteUser ${v.email}: ${r.error.message}`);
    }
  }
  console.log(`Removed @exam.test accounts: ${victims.length}`);
  if (kept.length) console.log(`Kept (not proctors, still able to log in): ${kept.map((k: any) => `${k.email} [${k.role}]`).join(', ')}`);

  // 2. Create / update the professors
  const existing = new Map<string, string>();
  for (let page = 1; ; page++) {
    const r = await db.auth.admin.listUsers({ page, perPage: 1000 });
    const users = r.data?.users || [];
    users.forEach((u: any) => u.email && existing.set(u.email.toLowerCase(), u.id));
    if (users.length < 1000) break;
  }

  const ids: string[] = [];
  const subjectRows: { proctor_id: string; subject_code: string }[] = [];
  for (const p of people) {
    let id = existing.get(p.email);
    if (!id) {
      const r = await db.auth.admin.createUser({ email: p.email, password: PASSWORD, email_confirm: true });
      if (r.error) throw new Error(`createUser ${p.email}: ${r.error.message}`);
      id = r.data.user.id;
    } else {
      const r = await db.auth.admin.updateUserById(id, { password: PASSWORD });
      if (r.error) throw new Error(`password ${p.email}: ${r.error.message}`);
    }
    if (p.dept && !depId.has(p.dept)) console.warn(`Department "${p.dept}" not found for ${p.full}`);
    ok(await db.from('profiles').upsert({
      id, full_name: p.full, email: p.email, role: 'proctor', status: 'active',
      department_id: depId.get(p.dept) ?? null,
      skip_otp: true,                       // test emails cannot receive an OTP code
    }), `profile ${p.email}`);
    ids.push(id);
    for (const code of p.subjects.keys()) subjectRows.push({ proctor_id: id, subject_code: code });
  }

  // 3. Assigned subjects
  for (const part of chunk(ids)) ok(await db.from('proctor_subjects').delete().in('proctor_id', part), 'clear proctor_subjects');
  for (const part of chunk(subjectRows)) ok(await db.from('proctor_subjects').insert(part), 'proctor_subjects');

  // 4. Optional availability (the demo proctors had Nov 17-20, 08:00-19:00)
  if (SEED_AVAILABILITY) {
    for (const part of chunk(ids)) ok(await db.from('availability').delete().in('proctor_id', part), 'clear availability');
    const avail = ids.flatMap((pid) => DATES.map((date) => ({ proctor_id: pid, date, start_time: '08:00', end_time: '19:00' })));
    for (const part of chunk(avail)) ok(await db.from('availability').insert(part), 'availability');
  }

  console.log(`Professors: ${ids.length}, subject assignments: ${subjectRows.length}`);
}

main().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
