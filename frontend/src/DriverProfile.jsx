import React from "react";
import ParkingLoader from "./ParkingLoader.jsx";
import { visitTime } from "./VisitDetails.jsx";
import { PageHeading } from "./WorkspaceShell.jsx";
import { usernameHint, usernamePattern } from "./username.js";

export default function DriverProfile({ username, access, strikes, resumesAt, busy, onSave }) {
  return <>
    <PageHeading title="Profile" />
    <div className="split-rails">
      <details className="panel driver-profile-edit">
        <summary>
          <span><strong>Edit profile</strong><small>{username || "No username set"}</small></span>
          <span className="profile-chevron" aria-hidden="true" />
        </summary>
        <div className="driver-profile-editor">
          <form className="driver-controls" onSubmit={(event) => {
            event.preventDefault();
            onSave(new FormData(event.currentTarget).get("username"));
          }}>
            <label>Username
              <input key={username} name="username" autoComplete="username" defaultValue={username || ""}
                required minLength={3} maxLength={24} pattern={usernamePattern} disabled={busy}
                aria-describedby="username-format" />
            </label>
            <button className="primary" disabled={busy}>Save username</button>
          </form>
          <p id="username-format">{usernameHint} Usernames are unique.</p>
        </div>
      </details>
      <section className="panel driver-strikes">
        <h2>No-show strikes</h2>
        {access ? <>
          <p className="strike-count"><strong>{strikes.length}</strong> active · Suspension at {access.strike_limit}</p>
          <div className={"strike-progress" + (resumesAt ? " suspended" : "")} role="meter"
            aria-label="No-show strikes" aria-valuemin={0} aria-valuemax={access.strike_limit}
            aria-valuenow={Math.min(strikes.length, access.strike_limit)}
            aria-valuetext={strikes.length + " active, suspension at " + access.strike_limit}>
            {Array.from({ length: access.strike_limit }, (_, index) =>
              <span key={index} className={index < strikes.length ? "filled" : undefined} aria-hidden="true" />)}
          </div>
          <p>Each strike expires 20 days after the missed check-in deadline.</p>
          {resumesAt && <p className="driver-feedback error" role="status">
            New bookings are suspended until {visitTime(resumesAt)} PKT.
          </p>}
          {strikes.length > 0 && <ul>
            {strikes.map((strike) => <li key={strike.reference}>
              <strong>{strike.reference}</strong>
              <span>Missed {visitTime(strike.issued_at)} PKT</span>
              <span>Expires {visitTime(strike.expires_at)} PKT</span>
            </li>)}
          </ul>}
        </> : <ParkingLoader label="Loading booking access…" />}
      </section>
    </div>
  </>;
}
