import React, { useEffect, useId, useRef, useState } from "react";
import "./dropdown.css";

function normalizeName(name) {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function prefixDistance(query, name) {
  const rows = [Array.from({ length: name.length + 1 }, (_, index) => index)];
  for (let i = 1; i <= query.length; i++) {
    const row = [i];
    for (let j = 1; j <= name.length; j++) {
      const substitution = query[i - 1] === name[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, rows[i - 1][j] + 1, rows[i - 1][j - 1] + substitution);
      if (i > 1 && j > 1 && query[i - 1] === name[j - 2] && query[i - 2] === name[j - 1]) {
        row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1);
      }
    }
    rows.push(row);
  }
  return Math.min(...rows[query.length]);
}

function matchScore(query, name) {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(" " + query)) return 2;
  if (name.includes(query)) return 3;
  if (query.length < 4) return Infinity;

  const limit = query.length >= 8 ? 2 : 1;
  const words = name.split(" ");
  const distance = Math.min(...words.map((_, index) => {
    const suffix = words.slice(index).join(" ");
    return prefixDistance(query, suffix.slice(0, query.length + limit));
  }));
  return distance <= limit ? 3 + distance : Infinity;
}

export default function FacilitySearch({ facilities, facility, onChange, disabled }) {
  const id = useId();
  const input = useRef(null);
  const list = useRef(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [opensUp, setOpensUp] = useState(false);
  const [active, setActive] = useState(0);
  const search = normalizeName(query);
  const matches = open && search ? facilities
    .map((item) => ({ item, score: matchScore(search, normalizeName(item.name)) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name))
    .map(({ item }) => item) : facilities;
  const visible = open && !disabled;
  const expanded = visible && matches.length > 0;

  useEffect(() => {
    const menu = list.current;
    const option = menu?.children[active];
    if (!option) return;
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [active, expanded, query]);

  function showOptions(index) {
    const bounds = input.current.getBoundingClientRect();
    const roomBelow = window.innerHeight - bounds.bottom;
    setOpensUp(roomBelow < 224 && bounds.top > roomBelow);
    setActive(index);
    setOpen(true);
  }

  function choose(item) {
    onChange(item.id);
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "Escape":
        if (!visible) return;
        event.preventDefault();
        setOpen(false);
        break;
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!visible) showOptions(0);
        else setActive(Math.max(0, Math.min(matches.length - 1, active + (event.key === "ArrowDown" ? 1 : -1))));
        break;
      case "Enter":
        if (!visible) return;
        event.preventDefault();
        if (matches[active]) choose(matches[active]);
        break;
    }
  }

  const placement = opensUp ? "above" : "below";
  return <div className="dropdown facility-search">
    <label htmlFor={id} id={id + "-label"}>Parking facility</label>
    <input id={id} ref={input} type="text" role="combobox" autoComplete="off"
      placeholder="Search by facility name" value={facility?.name ?? query} disabled={disabled}
      aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded ? id + "-list" : undefined}
      aria-activedescendant={expanded && matches[active] ? id + "-option-" + active : undefined}
      onFocus={(event) => { if (facility) event.currentTarget.select(); }}
      onBlur={() => setOpen(false)} onKeyDown={handleKeyDown}
      onChange={(event) => {
        setQuery(event.target.value);
        if (facility) onChange("");
        showOptions(0);
      }} />
    {expanded && <ul className="dropdown-options" data-placement={placement} id={id + "-list"}
      ref={list} role="listbox" aria-labelledby={id + "-label"} onMouseDown={(event) => event.preventDefault()}>
      {matches.map((item, index) => <li key={item.id} id={id + "-option-" + index} role="option"
        aria-selected={index === active} data-active={index === active} onClick={() => choose(item)}>
        <span>{item.name}</span>
        {item.address && <small>{item.address}</small>}
      </li>)}
    </ul>}
    {visible && !expanded && <p className="dropdown-options facility-search-empty" data-placement={placement}
      role="status">No matching facilities</p>}
  </div>;
}
