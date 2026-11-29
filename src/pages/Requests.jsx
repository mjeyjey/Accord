import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Badge, TableSkeleton, useLock, useUi } from "../components/ui";
import { groupBy, groupByPeriod, periodTitle } from "../lib/periods";
import Icon from "../components/icons";
const fmt = (d) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const closesIn = (iso) => {
  const m = Math.max(
    0,
    Math.round((new Date(iso).getTime() - Date.now()) / 60000),
  );
  return m >= 1440
    ? `in ${Math.floor(m / 1440)}d`
    : m >= 60
      ? `in ${Math.floor(m / 60)}h ${m % 60}m`
      : `in ${m}m`;
};
export default function Requests() {
  const ui = useUi();
  const [locked, guard] = useLock();
  const [rows, setRows] = useState(null);
  const [periods, setPeriods] = useState([]);
  const [busy, setBusy] = useState("");
  const [pf, setPf] = useState("");
  const [fdept, setFdept] = useState("");
  const [fprog, setFprog] = useState("");
  const [fyear, setFyear] = useState("");
  const [q, setQ] = useState("");
  const load = () => {
    api
      .action("requests", {})
      .then((r) => setRows(r))
      .catch((e) => {
        ui.toast.error(e.message);
        setRows([]);
      });
    api
      .list("exam_periods")
      .then((p) =>
        setPeriods(
          p.filter((x) => x.status !== "ended" && x.status !== "draft"),
        ),
      )
      .catch(() => {});
  };
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);
  const take = guard(async (list, title, message) => {
    const ok = await ui.confirm({ title, message, confirmLabel: "Accept" });
    if (!ok) return;
    const key = list.map((x) => x.id).join();
    setBusy(key);
    try {
      const r = await api.action("accept", {
        schedule_ids: list.map((x) => x.id),
      });
      const gone = new Set(list.map((x) => x.id));
      setRows((cur) => (cur || []).filter((x) => !gone.has(x.id)));
      ui.toast.success(
        r.skipped
          ? `${r.accepted} accepted, ${r.skipped} skipped.`
          : "Accepted. It is now in My schedule.",
      );
    } catch (e) {
      ui.toast.error(e.message);
    }
    setBusy("");
    load();
  });
  const pfv = periods.some((p) => p.id === pf) ? pf : "";
  const selected = periods.find((p) => p.id === pfv);
  const deptKey = (r) => r.department_id || "unassigned";
  const deptLabel = (r) => r.department_code || "Unassigned";
  const periodRows = (rows || []).filter((r) => !pfv || r.period_id === pfv);
  const departments = groupBy(periodRows, deptKey)
    .map((rs) => rs[0])
    .sort((a, b) => deptLabel(a).localeCompare(deptLabel(b)));
  const scoped = periodRows.filter((r) => !fdept || deptKey(r) === fdept);
  const progs = [...new Set(scoped.map((r) => r.program).filter(Boolean))].sort();
  const years = [...new Set(scoped.filter((r) => !fprog || r.program === fprog).map((r) => r.year).filter(Boolean))].sort((a, b) => a - b);
  const selectPeriod = (id) => { setPf(id); setFdept(""); setFprog(""); setFyear(""); };
  const needle = q.trim().toLowerCase();
  const shown = (rows || []).filter((r) =>
    (!pfv || r.period_id === pfv) && (!fdept || deptKey(r) === fdept) && (!fprog || r.program === fprog) && (!fyear || String(r.year) === fyear) &&
    (!needle || `${deptLabel(r)} ${r.department_name || ""} ${r.section} ${r.program} year ${r.year} ${r.subjects}`.toLowerCase().includes(needle)));
  const groups = groupByPeriod(
    shown,
    [],
    (r) => r.exam_date,
    (r) => r.period,
  );
  const openCount = (id) =>
    (rows || []).filter((r) => r.period_id === id && r.can_accept).length;
  const hoursOf = (p) => p?.accept_cutoff_hours ?? 1;
  return (
    <>
      <section className="tipcard">
        <span className="tipico tipico--plain">
          <Icon name="flag" />
        </span>
        <p>
          Sections still without a proctor, from every ongoing exam period. Each
          period has its own limit for how many hours before an exam you can
          still accept. You stay with one section (one room) per day, so take
          all days of a section to keep the same room.
        </p>
      </section>
      {rows !== null && periods.length > 0 && (
        <div className="tabs">
          <button className={!pfv ? "on" : ""} onClick={() => selectPeriod("")}>
            <Icon name="list" size={16} /><span>All periods</span>
          </button>
          {periods.map((p) => (
            <button
              key={p.id}
              className={pfv === p.id ? "on" : ""}
              onClick={() => selectPeriod(p.id)}
            >
              <Icon name="flag" size={16} /><span>{p.name} · {openCount(p.id)}</span>
            </button>
          ))}
        </div>
      )}
      {selected && (
        <p className="muted" style={{ margin: "-6px 4px 14px" }}>
          {selected.name}: you can accept until{" "}
          {hoursOf(selected) === 0
            ? "the exam starts"
            : `${hoursOf(selected)} hour${hoursOf(selected) === 1 ? "" : "s"} before it starts`}
          .
        </p>
      )}
      {rows !== null && (
        <div className="bar">
          <input placeholder="Search department, program, year, section, subject" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
          <select value={fdept} onChange={(e) => { setFdept(e.target.value); setFprog(""); setFyear(""); }}>
            <option value="">All departments</option>
            {departments.map((r) => <option key={deptKey(r)} value={deptKey(r)}>{deptLabel(r)}</option>)}
          </select>
          <select value={fprog} onChange={(e) => { setFprog(e.target.value); setFyear(""); }}>
            <option value="">All programs</option>{progs.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select value={fyear} onChange={(e) => setFyear(e.target.value)}>
            <option value="">All years</option>{years.map((y) => <option key={y} value={y}>Year {y}</option>)}
          </select>
        </div>
      )}
      {rows === null ? (
        <section className="card">
          <TableSkeleton rows={5} cols={4} />
        </section>
      ) : (
        <>
          {groups.map((g) => (
            <section key={g.key} style={{ marginBottom: 20 }}>
              <h3 style={{ margin: "12px 0" }}>{periodTitle(g.period)}</h3>
              {groupBy(g.rows, deptKey)
                .sort((a, b) => deptLabel(a[0]).localeCompare(deptLabel(b[0])))
                .map((department) => {
                  const info = department[0];
                  const levels = groupBy(department, (r) => `${r.program}|${r.year}`)
                    .sort((a, b) => String(a[0].program).localeCompare(String(b[0].program)) || Number(a[0].year) - Number(b[0].year));
                  return (
                    <details className="prog" key={deptKey(info)} open>
                      <summary>
                        {info.department_logo && <img className="dlogo" src={info.department_logo} alt="" />}
                        <span className="pname">{deptLabel(info)}</span>
                        <span className="muted">{info.department_name ? `${info.department_name} · ` : ""}{levels.length} program/year group{levels.length === 1 ? "" : "s"}</span>
                        <span className="chev" />
                      </summary>
                      <div className="yeargrid">
                        {levels.map((level) => {
                          const first = level[0];
                          const sections = groupBy(level, (r) => r.section_id)
                            .sort((a, b) => a[0].section.localeCompare(b[0].section));
                          return (
                            <div className="yearcard" key={`${first.program}|${first.year}`}>
                              <div className="yc-head">
                                <div><small>{first.program}</small><h4>Year {first.year}</h4></div>
                                <Badge>{sections.length} section{sections.length === 1 ? "" : "s"}</Badge>
                              </div>
                              {sections.map((days) => {
                                days = [...days].sort((a, b) => `${a.exam_date} ${a.start}`.localeCompare(`${b.exam_date} ${b.start}`));
                                const f = days[0];
                                const ok = days.filter((d) => d.can_accept);
                                const allKey = ok.map((d) => d.id).join();
                                return (
                                  <div className="request-section" key={f.section_id} style={{ borderTop: "1px solid var(--line, #8884)", paddingTop: 12, marginTop: 12 }}>
                                    <div className="yc-head">
                                      <div>
                                        <small>
                                          {days.length} open day{days.length === 1 ? "" : "s"}
                                        </small>
                                        <h4>{f.section}</h4>
                                      </div>
                                    </div>
                                    <ul className="daylist">
                                      {days.map((r) => (
                                        <li key={r.id}>
                                          <div className="dl-top">
                                            <strong>{fmt(r.exam_date)}</strong>
                                            <time>
                                              {r.start}-{r.end}
                                            </time>
                                            <span className="muted">Room {r.room}</span>
                                            <span className="muted mhide">
                                              · closes {closesIn(r.closes_at)}
                                            </span>
                                          </div>
                                          <div className="muted">{r.subjects}</div>
                                          {r.can_accept ? (
                                            <button
                                              className="sm"
                                              disabled={!!busy || locked}
                                              aria-busy={busy === r.id}
                                              onClick={() =>
                                                take(
                                                  [r],
                                                  "Take this day?",
                                                  `You will proctor ${r.section} on ${fmt(r.exam_date)}, ${r.start}-${r.end}, room ${r.room}.`,
                                                )
                                              }
                                            >
                                              Accept this day
                                            </button>
                                          ) : (
                                            <Badge tone="amber">{r.reason}</Badge>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                    {ok.length > 1 && (
                                      <button
                                        disabled={!!busy || locked}
                                        aria-busy={busy === allKey}
                                        onClick={() =>
                                          take(
                                            ok,
                                            "Take all available days?",
                                            `You will proctor ${f.section} on ${ok.length} days. You keep the same section and room for the whole exam period.`,
                                          )
                                        }
                                      >
                                        {busy === allKey
                                          ? "Saving…"
                                          : `Take all ${ok.length} available days`}
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  );
                })}
            </section>
          ))}
          {!groups.length && (
            <section className="card">
              <p className="muted" style={{ margin: 0 }}>
                {q.trim() || fdept || fprog || fyear
                  ? "No assignments match your filters. Try clearing a filter or search."
                  : selected
                    ? `No open assignments in ${selected.name} are available to you right now.`
                    : "No open assignments are available to you right now."}
              </p>
            </section>
          )}
        </>
      )}
    </>
  );
}
