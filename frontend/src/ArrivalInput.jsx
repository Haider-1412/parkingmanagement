import React, { useEffect, useState } from "react";
import { localDateTime } from "./VisitDetails.jsx";

const minute = 60_000;

export function earliestArrival(now = Date.now()) {
  return localDateTime(Math.ceil((now + minute) / minute) * minute);
}

export default function ArrivalInput({ value, onValueChange, ...props }) {
  const [minimum, setMinimum] = useState(() => earliestArrival());
  const [adjusted, setAdjusted] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setMinimum(earliestArrival()), 1000);
    return () => clearInterval(timer);
  }, []);

  function adjust(input) {
    const currentMinimum = earliestArrival();
    if (!input.value || input.value >= currentMinimum) return false;
    setMinimum(currentMinimum);
    setAdjusted(true);
    onValueChange(currentMinimum);
    return true;
  }

  return <>
    <input {...props} type="datetime-local" value={value ?? minimum} min={minimum} required
      onChange={(event) => {
        setAdjusted(false);
        onValueChange(event.target.value);
      }}
      onBlur={(event) => adjust(event.currentTarget)}
      onInvalid={(event) => {
        if (event.currentTarget.validity.rangeUnderflow && adjust(event.currentTarget)) event.preventDefault();
      }} />
    {adjusted && <small role="status">Arrival moved to at least one minute from now.</small>}
  </>;
}
