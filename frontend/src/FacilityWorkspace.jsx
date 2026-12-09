import Dropdown from "./Dropdown.jsx";
import FacilitySales from "./FacilitySales.jsx";
import React, { useEffect, useRef, useState } from "react";
import FacilityReport from "./FacilityReport.jsx";
import FacilityOperators from "./FacilityOperators.jsx";
import { PageHeading, WorkspaceIcon, WorkspaceShell } from "./WorkspaceShell.jsx";
import "./facility.css";

const pages = [
  { id: "home", label: "Dashboard" },
  { id: "facilities", label: "Facilities" },
  { id: "layout", label: "Layout editor", shortLabel: "Layout" },
  { id: "operators", label: "Operators" },
  { id: "report", label: "Facility report", shortLabel: "Report" },
];

const facilitiesPath = "/api/facility-manager/facilities";
const emptyFacility = { name: "", address: "", hourly_rate: "", opens_at: null, closes_at: null };
const buildingTool = "building";
const spotTool = "spot";
const cellKey = (cell) => cell.grid_row + ":" + cell.grid_column;

function FacilityForm({ facility = emptyFacility, busy, onSave }) {
  const [schedule, setSchedule] = useState(facility.opens_at || facility.closes_at ? "specific" : "always");
  const alwaysOpen = schedule === "always";

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      name: form.get("name"),
      address: form.get("address"),
      hourly_rate: form.get("hourly_rate"),
      opens_at: alwaysOpen ? null : form.get("opens_at"),
      closes_at: alwaysOpen ? null : form.get("closes_at"),
    });
  }

  return <form className="facility-form" onSubmit={submit}>
    <label>Name<input name="name" defaultValue={facility.name} required maxLength={120} /></label>
    <label>Address<input name="address" defaultValue={facility.address} required maxLength={250} /></label>
    <label>Hourly rate (PKR)<input name="hourly_rate" type="number" min="0" step=".01"
      defaultValue={facility.hourly_rate} required /></label>
    <fieldset disabled={busy}>
      <legend>Operating hours</legend>
      <Dropdown label="Schedule" value={schedule} onChange={setSchedule} options={[
        { value: "always", label: "Open 24 hours" },
        { value: "specific", label: "Specific hours" },
      ]} />
      <label hidden={alwaysOpen}>Opens (PKT)<input name="opens_at" type="time" disabled={alwaysOpen}
        defaultValue={facility.opens_at?.slice(0, 5)} required /></label>
      <label hidden={alwaysOpen}>Closes (PKT)<input name="closes_at" type="time" disabled={alwaysOpen}
        defaultValue={facility.closes_at?.slice(0, 5)} required /></label>
    </fieldset>
    <button className="primary" disabled={busy}>{facility.id ? "Save details" : "Register facility"}</button>
  </form>;
}

function FacilityRemoval({ facility, busy, onRemove }) {
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState("");
  return <details className="facility-options" onToggle={(event) => {
    if (!event.currentTarget.open) { setConfirming(false); setName(""); }
  }}>
    <summary>Facility options</summary>
    <div className="facility-removal">
      <h3>Remove facility</h3>
      <p>Only facilities with no booking history can be removed. Removal permanently deletes the facility, its layout, maintenance closures, and operator assignments. Operator accounts are kept.</p>
      {!confirming ? <button type="button" disabled={busy} onClick={() => setConfirming(true)}>Remove this facility…</button>
        : <form onSubmit={(event) => {
          event.preventDefault();
          if (name === facility.name && !busy) onRemove(facility, name);
        }}>
          <label>Type “{facility.name}” to confirm<input autoFocus value={name} autoComplete="off" disabled={busy}
            onChange={(event) => setName(event.target.value)} /></label>
          <div className="facility-actions">
            <button type="button" disabled={busy} onClick={() => { setConfirming(false); setName(""); }}>Cancel removal</button>
            <button className="facility-remove-confirm" disabled={busy || name !== facility.name}>Permanently remove facility</button>
          </div>
        </form>}
    </div>
  </details>;
}

function LayoutEditor({ facility, busy, dirty, setDirty, onSaveLayout, onAddClosure, onRemoveClosure }) {
  const [spots, setSpots] = useState(facility.spots);
  const [buildings, setBuildings] = useState(facility.buildings);
  const [tool, setTool] = useState(null);
  const [selected, setSelected] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [fit, setFit] = useState(false);
  const layoutScroll = useRef(null);
  const tiles = new Map(buildings.map((block) => [cellKey(block), { kind: buildingTool, cell: block }]));
  for (const spot of spots) tiles.set(cellKey(spot), { kind: spotTool, cell: spot });
  const selectedTile = tiles.get(selected);
  const columns = Math.min(40, Math.max(14, ...Array.from(tiles.values(), ({ cell }) => cell.grid_column + 2)));
  const rows = Math.min(30, Math.max(10, ...Array.from(tiles.values(), ({ cell }) => cell.grid_row + 2)));
  const now = Date.now();
  const blocked = new Set(facility.maintenance.filter((window) =>
    Date.parse(window.starts_at) <= now && now < Date.parse(window.ends_at)).map((window) => window.slot_id));

  useEffect(() => {
    setSpots(facility.spots);
    setBuildings(facility.buildings);
    setDirty(false);
  }, [facility.spots, facility.buildings, setDirty]);

  function place(kind, target, source) {
    const targetKey = cellKey(target);
    if (busy || tiles.has(targetKey)) return;
    if (kind === spotTool) {
      if (source) {
        setSpots(spots.map((spot) => cellKey(spot) === source ? { ...spot, ...target } : spot));
      } else {
        const labels = new Set(spots.map((spot) => spot.label));
        let number = 1;
        while (labels.has("P" + number)) number++;
        setSpots([...spots, { ...target, label: "P" + number }]);
      }
    } else if (kind === buildingTool) {
      setBuildings([...buildings.filter((cell) => cellKey(cell) !== source), target]);
    } else {
      return;
    }
    setDirty(true);
    setSelected(targetKey);
  }

  function beginDrag(event, kind, source) {
    if (busy) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData("text/plain", kind);
    event.dataTransfer.effectAllowed = source ? "move" : "copy";
    setDragging({ kind, source });
  }

  function removeCell(key) {
    setSpots(spots.filter((spot) => cellKey(spot) !== key));
    setBuildings(buildings.filter((cell) => cellKey(cell) !== key));
    setDirty(true);
    setSelected(null);
  }

  return <div className="editor-rails">
    <div className="layout-shell panel">
    <h2>{facility.name}</h2>
    <div className="layout-toolbar" aria-label="Layout tools">
      <button type="button" disabled={busy} aria-pressed={tool === null} onClick={() => setTool(null)}>Select</button>
      <button type="button" draggable={!busy} onDragStart={(event) => beginDrag(event, spotTool)}
        onDragEnd={() => setDragging(null)} aria-pressed={tool === spotTool}
        disabled={busy} onClick={() => setTool(tool === spotTool ? null : spotTool)}>
        <span className="swatch parking-swatch" /> Parking space
      </button>
      <button type="button" draggable={!busy} onDragStart={(event) => beginDrag(event, buildingTool)}
        onDragEnd={() => setDragging(null)} aria-pressed={tool === buildingTool}
        disabled={busy} onClick={() => setTool(tool === buildingTool ? null : buildingTool)}>
        <span className="swatch building-swatch" /> Building
      </button>
      <button type="button" disabled={busy} aria-pressed={tool === "clear"}
        onClick={() => setTool("clear")}>Clear</button>
      <button type="button" aria-pressed={fit} onClick={() => {
        if (!fit) layoutScroll.current.scrollLeft = 0;
        setFit(!fit);
      }}>Fit to screen</button>
      <button type="button" className="primary save-layout"
        disabled={!dirty || busy} onClick={() => onSaveLayout({ spots, buildings })}>Save layout</button>
    </div>
    <p className="layout-pan-hint" id="layout-pan-hint">{fit
      ? "Turn off Fit to screen for larger cells."
      : "Swipe or scroll within the grid to see more rows and columns."}</p>
    <div className="layout-scroll" ref={layoutScroll} tabIndex={0} role="region" aria-label="Parking layout"
      aria-describedby="layout-pan-hint">
      <div className={"layout-grid" + (fit ? " fitted" : "")} style={{ "--layout-columns": columns }}>
        {Array.from({ length: rows * columns }, (_, index) => {
          const cell = { grid_row: Math.floor(index / columns), grid_column: index % columns };
          const key = cellKey(cell);
          const tile = tiles.get(key);
          const status = tile?.kind === spotTool
            ? blocked.has(tile.cell.id) ? "Closed" : tile.cell.occupied ? "In use" : "Open"
            : null;
          const isSelected = selected === key;
          const name = tile?.kind === spotTool ? tile.cell.label + ", " + status
            : tile ? "Building" : "Empty cell";
          const position = " row " + (cell.grid_row + 1) + ", column " + (cell.grid_column + 1);
          return <button key={key} type="button" className={[
            "grid-cell", tile?.kind || "", status === "Closed" ? "closed" : status === "In use" ? "in-use" : "", isSelected ? "selected" : "",
          ].join(" ")}
            aria-label={name + position} title={name + position} aria-pressed={isSelected}
            draggable={Boolean(tile) && !busy}
            onDragStart={(event) => tile && beginDrag(event, tile.kind, key)}
            onDragEnd={() => setDragging(null)}
            onDragOver={(event) => {
              if (dragging && !tile && !busy) {
                event.preventDefault();
                event.dataTransfer.dropEffect = dragging.source ? "move" : "copy";
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging) place(dragging.kind, cell, dragging.source);
              setDragging(null);
            }}
            onClick={() => {
              if (tool === "clear") {
                if (tile && !busy) removeCell(key);
              } else if (tile || !tool) setSelected(key);
              else place(tool, cell);
            }}>
            {status ? <><strong>{tile.cell.label}</strong><small>{status}</small></>
              : tile ? "BLDG" : "\u00b7"}
          </button>;
        })}
      </div>
    </div>
    </div>
    <section className="panel editor-properties">
    <h2>Cell properties</h2>
    {selected ? <p>Row {Number(selected.split(":")[0]) + 1}, column {Number(selected.split(":")[1]) + 1}</p>
      : <p>Select a cell to view its properties.</p>}
    {selected && !selectedTile && <p>Empty cell</p>}
    {selectedTile && <div className="selection-tools">
      {selectedTile.kind === spotTool ? <label>Space label <input value={selectedTile.cell.label}
        maxLength={24} disabled={busy} onChange={(event) => {
          const label = event.target.value;
          setSpots(spots.map((spot) => cellKey(spot) === selected ? { ...spot, label } : spot));
          setDirty(true);
        }} /></label> : <span>Building</span>}
      <button type="button" disabled={busy} onClick={() => removeCell(selected)}>Remove cell</button>
    </div>}
    {selectedTile?.kind === spotTool && selectedTile.cell.id && !dirty &&
      <section className="closures" key={selectedTile.cell.id}>
        <h3>Maintenance closures</h3>
        <form className="closure-form" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          onAddClosure(selectedTile.cell.id, {
            starts_at: form.get("starts_at") + ":00+05:00",
            ends_at: form.get("ends_at") + ":00+05:00",
          });
        }}>
          <label>From (PKT)<input type="datetime-local" name="starts_at" required /></label>
          <label>To (PKT)<input type="datetime-local" name="ends_at" required /></label>
          <button disabled={busy}>Add closure</button>
        </form>
        {facility.maintenance.filter((window) => window.slot_id === selectedTile.cell.id).map((window) =>
          <p key={window.id}>{formatTime(window.starts_at)} to {formatTime(window.ends_at)}{" "}
            <button type="button" disabled={busy} onClick={() => onRemoveClosure(window.id)}>Remove closure</button>
          </p>)}
      </section>}
    </section>
  </div>;
}

function formatTime(value) {
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short",
  }).format(new Date(value));
}

export default function FacilityWorkspace({ initialFacilities, username, request, onSignOut }) {
  const [page, setPage] = useState("home");
  const [facilities, setFacilities] = useState(initialFacilities);
  const [current, setCurrent] = useState(null);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [dirty, setDirty] = useState(false);
  const [layoutChanged, setLayoutChanged] = useState(false);
  const path = current ? facilitiesPath + "/" + current.id : facilitiesPath;

  function allowDiscard() {
    return !dirty || window.confirm("Discard your unsaved layout changes?");
  }

  async function perform(action, success, refreshLayout = false) {
    setBusy(true);
    setMessage("");
    setFailure("");
    setLayoutChanged(false);
    try {
      const record = await action();
      setCurrent((previous) => !refreshLayout && previous?.id === record.id
        ? { ...record, spots: previous.spots, buildings: previous.buildings, layout_revision: previous.layout_revision }
        : record);
      setCreating(false);
      setFacilities((previous) => [...previous.filter((item) => item.id !== record.id), record]
        .sort((a, b) => a.name.localeCompare(b.name)));
      if (success) setMessage(success);
    } catch (error) {
      setFailure(error.message);
      setLayoutChanged(error.code === "layout_changed");
    } finally {
      setBusy(false);
    }
  }

  function navigate(next) {
    if (busy || next === page) return;
    setMessage("");
    setFailure("");
    setLayoutChanged(false);
    setPage(next);
  }

  function chooseFacility(id, next = page, reload = false) {
    if (busy) return;
    if (current?.id === id && !reload) {
      navigate(next);
      return;
    }
    if (!allowDiscard()) return;
    if (!id) {
      setCurrent(null);
      setDirty(false);
      setFailure("");
      setMessage("");
      setLayoutChanged(false);
      return;
    }
    perform(async () => {
      const facility = await request(facilitiesPath + "/" + id);
      setPage(next);
      return facility;
    }, "", true);
  }

  async function removeFacility(facility, confirmationName) {
    if (busy) return;
    if (current?.id === facility.id && !allowDiscard()) return;
    setBusy(true);
    setMessage("");
    setFailure("");
    try {
      await request(facilitiesPath + "/" + facility.id, "DELETE", { confirmation_name: confirmationName });
      setFacilities((items) => items.filter((item) => item.id !== facility.id));
      setCurrent((selected) => selected?.id === facility.id ? null : selected);
      if (current?.id === facility.id) setDirty(false);
      setEditingId(null);
      setMessage(facility.name + " removed.");
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <WorkspaceShell role="Facility manager" username={username} items={pages} page={page} onNavigate={navigate}
    onSignOut={() => { if (allowDiscard()) onSignOut(); }}>
    <section className="facility-workspace">
      {page === "home" ? <FacilitySales facilities={facilities} request={request} onAddFacility={() => {
        setEditingId(null);
        setCreating(true);
        navigate("facilities");
      }} /> : <>
      <PageHeading title={pages.find(({ id }) => id === page).label}
        action={page === "facilities" && <button disabled={busy} className="primary"
          onClick={() => { setEditingId(null); setCreating(!creating); }}>{creating ? "Cancel" : "Add facility"}</button>} />
      {message && <p className="facility-feedback" role="status">{message}</p>}
      {failure && <p className="facility-feedback error" role="alert">{failure}</p>}
      {page === "layout" && current && layoutChanged && <button type="button" disabled={busy}
        onClick={() => chooseFacility(current.id, "layout", true)}>Reload layout</button>}
      {page === "facilities" && <>
        {creating && <div className="panel"><h2>Register facility</h2><FacilityForm busy={busy} onSave={(body) => {
          if (allowDiscard()) perform(() => request(facilitiesPath, "POST", body), "Facility registered.");
        }} /></div>}
        {facilities.length > 0 && <ul className="directory-list manager-facilities">{facilities.map((facility) =>
          <li key={facility.id} className="hover-card">
            <div className="facility-identity">
              <span><WorkspaceIcon name="facilities" /></span>
              <div><strong>{facility.name}</strong><p>{facility.address}</p></div>
            </div>
            <div className="facility-actions"><strong>PKR {facility.hourly_rate}/hr</strong>
              <button type="button" disabled={busy} aria-expanded={editingId === facility.id}
                aria-controls={"facility-details-" + facility.id}
                onClick={() => { setEditingId(editingId === facility.id ? null : facility.id); setCreating(false); setMessage(""); setFailure(""); }}>
                {editingId === facility.id ? "Close details" : "Edit details"}</button>
              <button type="button" disabled={busy} onClick={() => chooseFacility(facility.id, "layout")}>Layout</button>
            </div>
            {editingId === facility.id && <div className="facility-inline-details" id={"facility-details-" + facility.id}>
              <h2>Edit {facility.name}</h2>
              <FacilityForm facility={facility} busy={busy} onSave={(body) => {
                if (current?.id === facility.id || allowDiscard()) {
                  perform(() => request(facilitiesPath + "/" + facility.id, "PUT", body), "Facility details saved.");
                }
              }} />
              <FacilityRemoval key={facility.name} facility={facility} busy={busy} onRemove={removeFacility} />
            </div>}
          </li>)}</ul>}
        {!creating && !facilities.length && <p>No facilities yet.</p>}
      </>}
      {page !== "facilities" && (facilities.length ? <Dropdown label="Facility" className="manager-facility-picker"
        value={current?.id || ""} disabled={busy} onChange={(id) => chooseFacility(id)}
        options={[{ value: "", label: "Choose a facility" }, ...facilities.map(({ id, name }) => ({ value: id, label: name }))]} /> : <div className="panel"><p>Register a facility to use this workspace.</p>
        <button type="button" onClick={() => navigate("facilities")}>Go to facilities</button></div>)}
      </>}
      {current && <React.Fragment key={current.id}>
        <div hidden={page !== "layout"}>
          <LayoutEditor facility={current} busy={busy} dirty={dirty} setDirty={setDirty}
            onSaveLayout={(body) => perform(() => request(path + "/layout", "PUT", {
              ...body, layout_revision: current.layout_revision,
            }), "Layout saved.", true)}
            onAddClosure={(spotId, body) => perform(() =>
              request(path + "/spots/" + spotId + "/maintenance", "POST", body), "Closure added.")}
            onRemoveClosure={(windowId) => perform(async () => {
              await request(path + "/maintenance/" + windowId, "DELETE");
              return { ...current, maintenance: current.maintenance.filter((window) => window.id !== windowId) };
            }, "Closure removed.")} />
        </div>
        {page === "operators" && <FacilityOperators path={path} request={request} />}
        {page === "report" && <FacilityReport path={path} request={request} />}
      </React.Fragment>}
    </section>
  </WorkspaceShell>;
}
