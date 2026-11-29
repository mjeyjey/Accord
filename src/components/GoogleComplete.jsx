import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { api } from "../lib/api";
import { LogoMark } from "./Logo";
import { Field, useLock } from "./ui";
import SubjectPicker from "./SubjectPicker";

export default function GoogleComplete({ onCancel }) {
  const [deps, setDeps] = useState([]), [subjects, setSubjects] = useState([]);
  const [f, setF] = useState({ full_name: "", role: "proctor", department_id: "", subject_codes: [], agree: false });
  const [err, setErr] = useState(""), [done, setDone] = useState(false);
  const [locked, guard] = useLock();
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setErr(""); };
  useEffect(() => {
    fetch("/api/signup").then((r) => r.json()).then((d) => Array.isArray(d) && setDeps(d)).catch(() => {});
    fetch("/api/signup?subjects=1").then((r) => r.json()).then((d) => Array.isArray(d) && setSubjects(d)).catch(() => {});
    supabase.auth.getSession().then(({ data }) => set("full_name", data.session?.user.user_metadata?.full_name || ""));
  }, []);
  const submit = guard(async (e) => {
    e.preventDefault();
    if (!f.full_name.trim()) return setErr("Enter your name");
    if (f.role === "head" && !f.department_id) return setErr("Choose the department you lead");
    if (!f.agree) return setErr("Please agree to the Terms and Conditions");
    let saved = {}; try { saved = JSON.parse(sessionStorage.getItem("accord-gtoken") || "{}") || {}; } catch { /* ignore */ }
    try {
      await api.post("signup", { google: true, full_name: f.full_name, role: f.role, department_id: f.department_id || null, subject_codes: f.role === "proctor" ? f.subject_codes : [], refresh_token: saved.token, google_email: saved.email });
      sessionStorage.removeItem("accord-gtoken"); setDone(true);
    } catch (x) { setErr(x.message); }
  });
  return <div className="auth solo"><main className="auth-center">
    <div className="brand"><LogoMark size={76} /><h1>Accord</h1><small>La Concepcion College</small></div>
    <form className="auth-card" onSubmit={submit} noValidate>
      {done ? <><h2>Request sent</h2><p className="sub">An admin {f.role === "head" ? "" : "or your department head "}will approve your account. Then sign in with Google and your exams will appear in your calendar.</p><button type="button" onClick={onCancel}>Back to login</button></> : <>
        <div><h2>Finish your account</h2><p className="sub">Signed in with Google. Tell us a bit more.</p></div>
        {err && <div className="alert error">{err}</div>}
        <Field label="I am a *"><select value={f.role} onChange={(e) => set("role", e.target.value)}><option value="proctor">Proctor</option><option value="head">Department head</option></select></Field>
        <Field label="Full name *"><input value={f.full_name} onChange={(e) => set("full_name", e.target.value)} /></Field>
        <Field label={f.role === "head" ? "Department *" : "Department"}><select value={f.department_id} onChange={(e) => set("department_id", e.target.value)}><option value="">{f.role === "head" ? "Select department" : "Unassigned"}</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.code} - {d.name}</option>)}</select></Field>
        {f.role === "proctor" && <Field label="Subjects you teach (you won't proctor these)"><SubjectPicker subjects={subjects} value={f.subject_codes} onChange={(v) => set("subject_codes", v)} /></Field>}
        <label style={{ flexDirection: "row", alignItems: "center", gap: 8, fontWeight: 400, textAlign: "left" }}><input type="checkbox" checked={f.agree} onChange={(e) => set("agree", e.target.checked)} /> I agree to the Terms and Conditions</label>
        <button type="submit" disabled={locked} aria-busy={locked}>Submit request</button><button type="button" className="link" onClick={onCancel}>Cancel</button>
      </>}
    </form>
  </main></div>;
}
