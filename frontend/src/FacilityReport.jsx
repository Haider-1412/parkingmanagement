import React, { useEffect, useRef, useState } from "react";
import { localDateTime } from "./VisitDetails.jsx";
import { WorkspaceIcon } from "./WorkspaceShell.jsx";

const number = (value) => Number(value).toLocaleString("en-PK", { maximumFractionDigits: 2 });
const money = (value) => "PKR " + Number(value).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateLabel = (value) => new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shiftDay = (value, offset) => {
  const date = new Date(value + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

function Comparison({ value, previous }) {
  const difference = Number(value) - Number(previous);
  const change = Number(previous) === 0
    ? difference === 0 ? "No change" : "New activity"
    : difference === 0 ? "No change" : `${difference > 0 ? "↑" : "↓"} ${number(Math.abs(difference / Number(previous) * 100))}%`;
  return <span className="report-change">{change}<small>Previous: {number(previous)}</small></span>;
}

function Trend({ report, metric }) {
  const [selected, setSelected] = useState(0);
  const revenue = metric === "revenue";
  const current = revenue ? report.revenue_by_day : report.visits_by_day;
  const previous = revenue ? report.previous_period.revenue_by_day : report.previous_period.visits_by_day;
  const value = (day) => Number(revenue ? day.amount : day.count);
  const format = revenue ? money : number;
  const max = Math.max(1, ...current.map(value), ...previous.map(value));
  const x = (index) => current.length === 1 ? 400 : 72 + index / (current.length - 1) * 684;
  const y = (amount) => 218 - amount / max * 180;
  const points = (days) => days.map((day, index) => `${x(index)},${y(value(day))}`).join(" ");
  const day = current[selected];
  const oldDay = previous[selected];
  return <>
    <div className="report-legend"><span>━ Selected period</span><span>┄ Previous period</span></div>
    <svg className="report-trend" viewBox="0 0 800 260" role="img"
      aria-label={`${revenue ? "Revenue collected" : "Completed visits"} by day, compared with the preceding period. Use the day selector or table for exact values.`}
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const position = (event.clientX - bounds.left) / bounds.width * 800;
        setSelected(Math.max(0, Math.min(current.length - 1, Math.round((position - 72) / 684 * (current.length - 1)))));
      }}
      onPointerDown={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const position = (event.clientX - bounds.left) / bounds.width * 800;
        setSelected(Math.max(0, Math.min(current.length - 1, Math.round((position - 72) / 684 * (current.length - 1)))));
      }}>
      {[0, 0.5, 1].map((fraction) => <g key={fraction}>
        <line x1="72" x2="756" y1={y(max * fraction)} y2={y(max * fraction)} className="report-gridline" />
        <text x="62" y={y(max * fraction) + 4} textAnchor="end">{Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(max * fraction)}</text>
      </g>)}
      <polygon points={`${x(0)},218 ${points(current)} ${x(current.length - 1)},218`} className="report-area" />
      <polyline points={points(previous)} className="report-previous-line" />
      <polyline points={points(current)} className="report-current-line" />
      <line x1={x(selected)} x2={x(selected)} y1="30" y2="218" className="report-crosshair" />
      <circle cx={x(selected)} cy={y(value(oldDay))} r="5" className="report-previous-dot" />
      <circle cx={x(selected)} cy={y(value(day))} r="6" className="report-current-dot" />
      <text x="72" y="247">{dateLabel(current[0].date)}</text>
      {current.length > 1 && <text x="756" y="247" textAnchor="end">{dateLabel(current.at(-1).date)}</text>}
    </svg>
    <div className="report-day-detail" aria-live="polite">
      <span>{dateLabel(day.date)}<strong>{format(value(day))}</strong></span>
      <span>Compared with {dateLabel(oldDay.date)}<strong>{format(value(oldDay))}</strong></span>
    </div>
    {current.length > 1 && <label className="report-day-picker">Explore a day · hover, tap, or use arrow keys
      <input type="range" min="0" max={current.length - 1} value={selected}
        aria-label="Day to inspect" aria-valuetext={`${dateLabel(day.date)}: ${format(value(day))}; previous: ${format(value(oldDay))}`}
        onChange={(event) => setSelected(Number(event.target.value))} />
    </label>}
  </>;
}

export default function FacilityReport({ path, request }) {
  const today = localDateTime(new Date()).slice(0, 10);
  const [first, setFirst] = useState(() => shiftDay(today, -6));
  const [last, setLast] = useState(today);
  const [range, setRange] = useState(() => ({ first: shiftDay(today, -6), last: today }));
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [rangeError, setRangeError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [metric, setMetric] = useState("visits");
  const [view, setView] = useState("chart");
  const toField = useRef(null);
  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    setReport(null);
    requestRef.current(path + "/report?" + new URLSearchParams(range))
      .then((result) => { if (active) setReport(result); })
      .catch((failure) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [path, range]);

  function load(event) {
    event.preventDefault();
    if (last < first) {
      setRangeError(true);
      toField.current.focus();
      return;
    }
    setRangeError(false);
    setRange({ first, last });
  }

  function preset(start) {
    setFirst(start);
    setLast(today);
    setRangeError(false);
    setRange({ first: start, last: today });
  }

  const previous = report?.previous_period;
  const busiest = report?.visits_by_day.reduce((best, day) => day.count > best.count ? day : best);
  return <section className="facility-report">
    <div className="panel report-filters">
      <div className="report-heading"><div><h2>Performance overview</h2><p>Explore your facility’s activity and collected revenue.</p></div>
        <div className="report-controls" aria-label="Quick date filters">
          {[["Today", today], ["Last 7 days", shiftDay(today, -6)], ["This month", today.slice(0, 8) + "01"]].map(([label, start]) =>
            <button type="button" key={label} aria-pressed={range.first === start && range.last === today} onClick={() => preset(start)}>{label}</button>)}
        </div>
      </div>
      <form className="closure-form report-range" onSubmit={load} onChange={() => setRangeError(false)}>
        <label>From (PKT)<input name="first" type="date" value={first} onChange={(event) => setFirst(event.target.value)} required /></label>
        <label>To (PKT)<input ref={toField} name="last" type="date" value={last} onChange={(event) => setLast(event.target.value)} required
          aria-invalid={rangeError || undefined} aria-describedby={rangeError ? "report-range-error" : undefined} />
          {rangeError && <span className="field-error" id="report-range-error">To must be on or after From.</span>}
        </label>
        <button className="primary" disabled={busy}>{busy ? "Loading…" : "View report"}</button>
      </form>
      <p className="report-note">Choose a date range of up to 366 days.</p>
    </div>
    {error && <p className="panel field-error" role="alert">{error} Choose View report to retry.</p>}
    {busy && <p className="panel" role="status">Loading activity, revenue, and period comparison…</p>}
    {report && <div className="report-results">
      <div className="report-period"><p><strong>{dateLabel(report.first)} – {dateLabel(report.last)}</strong><br />
        Compared with {dateLabel(previous.first)} – {dateLabel(previous.last)} · equal-length periods (PKT)</p>
        <span className="report-live"><span aria-hidden="true">●</span> {number(report.occupied_now)} occupied<br /><small>At {new Date(report.as_of).toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" })} PKT</small></span>
      </div>
      {report.last >= today && <p className="report-note">The selected period includes today or future dates; its totals are still accumulating.</p>}
      <dl className="report-totals">
        {[["Revenue collected", "collected_revenue", "report", money], ["Completed visits", "completed_sessions", "vehicles", number],
          ["Reservations", "reservations", "bookings", number], ["Occupied hours", "occupied_hours", "facilities", number]].map(([label, key, icon, format]) =>
          <div key={key}><dt><WorkspaceIcon name={icon} />{label}</dt><dd>{format(report[key])}</dd>
            <dd><Comparison value={report[key]} previous={previous[key]} /></dd></div>)}
      </dl>
      <section className="panel report-chart-panel">
        <div className="report-heading"><div><h2>{metric === "visits" ? "Daily completed visits" : "Daily revenue collected"}</h2>
          <p>{metric === "visits" ? "Visits are counted on their checkout date." : "Revenue is counted on the date payment was recorded. Amounts in PKR."}</p></div>
          <div className="report-controls" aria-label="Report view">{["chart", "table"].map((mode) => <button type="button" key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>{mode === "chart" ? "Chart" : "Table"}</button>)}</div>
        </div>
        <div className="report-controls report-metrics" aria-label="Trend metric">{["visits", "revenue"].map((item) => <button type="button" key={item} aria-pressed={metric === item} onClick={() => setMetric(item)}>{item === "visits" ? "Completed visits" : "Revenue collected"}</button>)}</div>
        {view === "chart" ? <Trend key={`${report.first}-${report.last}-${metric}`} report={report} metric={metric} />
          : <div className="report-table-scroll" role="region" aria-label="Daily report data" tabIndex={0}><table className="report-table">
            <caption>Daily {metric === "visits" ? "completed visits" : "revenue collected (PKR)"} · matched by day within each period</caption>
            <thead><tr><th scope="col">Date</th><th scope="col">Selected period</th><th scope="col">Previous date</th><th scope="col">Previous period</th></tr></thead>
            <tbody>{report.visits_by_day.map((day, index) => <tr key={day.date}><th scope="row">{dateLabel(day.date)}</th>
              <td>{metric === "visits" ? number(day.count) : money(report.revenue_by_day[index].amount)}</td>
              <td>{dateLabel(previous.visits_by_day[index].date)}</td><td>{metric === "visits" ? number(previous.visits_by_day[index].count) : money(previous.revenue_by_day[index].amount)}</td></tr>)}</tbody>
          </table></div>}
        {!report.completed_sessions && Number(report.collected_revenue) === 0 && <p className="report-note">No completed visits or collected revenue in this period. Try a wider date range.</p>}
      </section>
      <div className="report-insights">
        <div><span>Busiest day</span><strong>{busiest.count ? dateLabel(busiest.date) : "No completed visits"}</strong><small>{busiest.count ? `${number(busiest.count)} visits · earliest day if tied` : "Activity will appear here"}</small></div>
        <div><span>Average daily visits</span><strong>{number(report.completed_sessions / report.visits_by_day.length)}</strong><small>Includes days with no visits</small></div>
        <div><span>Average daily revenue</span><strong>{money(Number(report.collected_revenue) / report.revenue_by_day.length)}</strong><small>Collected payments across the period</small></div>
      </div>
    </div>}
  </section>;
}
