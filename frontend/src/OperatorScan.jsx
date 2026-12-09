import React, { useCallback, useEffect, useRef, useState } from "react";
import Dropdown from "./Dropdown.jsx";

function Camera({ onCode, onError }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const video = videoRef.current;
    let stopped = false;
    let stream;
    let timer;

    function stop() {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }

    function fail(message) {
      stop();
      onError(message);
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        fail("Camera access requires a supported browser on a secure connection. Enter the booking reference below.");
        return;
      }

      try {
        const { default: decodeQr } = await import("jsqr");
        if (stopped) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } }, audio: false,
        });
        if (stopped) {
          stop();
          return;
        }
        stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => {
          if (!stopped) fail("The camera disconnected. Try again or enter the booking reference below.");
        }));
        video.srcObject = stream;
        await video.play();

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        function scan() {
          if (stopped) return;
          if (video.readyState >= 2 && video.videoWidth) {
            const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.round(video.videoWidth * scale);
            const height = Math.round(video.videoHeight * scale);
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
            }
            context.drawImage(video, 0, 0, width, height);
            const { data } = context.getImageData(0, 0, width, height);
            const code = decodeQr(data, width, height, { inversionAttempts: "dontInvert" });
            if (code) {
              stop();
              onCode(code.data);
              return;
            }
          }
          timer = setTimeout(scan, 150);
        }
        scan();
      } catch (error) {
        if (stopped) return;
        const message = error.name === "NotAllowedError" ? "Camera permission was denied."
          : error.name === "NotFoundError" ? "No camera was found." : "Could not start the QR scanner.";
        fail(message + " Try again or enter the booking reference below.");
      }
    }

    start();
    return stop;
  }, [onCode, onError]);

  return <video className="operator-scan-video" ref={videoRef} autoPlay muted playsInline aria-label="QR scanner camera preview" />;
}

export default function OperatorScan({ facilities, request, setBusy, onSuccess, onClose }) {
  const [facility, setFacility] = useState(facilities.length === 1 ? facilities[0].id : "");
  const [reference, setReference] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const inFlight = useRef(false);

  const checkIn = useCallback(async (value) => {
    if (inFlight.current || !facility) return;
    setCameraOpen(false);
    setError("");
    setResult("");
    const normalized = value.trim().toUpperCase();
    if (!/^[A-Z0-9-]{1,12}$/.test(normalized)) {
      setError("This is not a booking reference. Use the driver's booking QR or enter the reference shown on the reservation.");
      return;
    }

    inFlight.current = true;
    setPending(true);
    setBusy(true);
    try {
      const booking = await request("/api/operator/bookings/scan-check-in", "POST", {
        facility_id: facility, reference: normalized,
      });
      const message = `Checked in ${booking.reference} · ${booking.facility} · Space ${booking.spot} · ${booking.plate}`;
      setResult(message);
      setReference("");
      onSuccess(message);
    } catch (failure) {
      setError(failure.message);
    } finally {
      inFlight.current = false;
      setPending(false);
      setBusy(false);
    }
  }, [facility, request, setBusy, onSuccess]);

  const cameraError = useCallback((message) => {
    setCameraOpen(false);
    setError(message);
  }, []);

  return <dialog ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
    className="operator-processing operator-scan" aria-labelledby="scan-heading" onClose={onClose}
    onCancel={(event) => { if (inFlight.current) event.preventDefault(); }}>
    <div className="dialog-heading">
      <h2 id="scan-heading">Scan booking QR</h2>
      <form method="dialog"><button disabled={pending}>Close</button></form>
    </div>
    <div className="operator-scan-controls">
      <Dropdown label="Current facility" value={facility} disabled={pending || cameraOpen}
        options={[
          ...(facilities.length === 1 ? [] : [{ value: "", label: "Select your facility" }]),
          ...facilities.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        onChange={(value) => { setFacility(value); setError(""); setResult(""); }} />
      <button type="button" className="primary" disabled={!facility || pending} onClick={() => {
        setError("");
        setResult("");
        setCameraOpen(!cameraOpen);
      }}>{cameraOpen ? "Stop camera" : "Start camera"}</button>
    </div>
    {cameraOpen && <>
      <p>Hold the driver’s booking QR in view to check in automatically.</p>
      <Camera onCode={checkIn} onError={cameraError} />
    </>}
    <form className="operator-scan-controls" onSubmit={(event) => {
      event.preventDefault();
      checkIn(reference);
    }}>
      <label>Booking reference<input required maxLength={12} autoCapitalize="characters" spellCheck={false}
        value={reference} onChange={(event) => setReference(event.target.value)} disabled={!facility || pending} /></label>
      <button disabled={!facility || pending}>Check in by reference</button>
    </form>
    {pending && <p role="status">Checking in…</p>}
    {error && <p className="driver-feedback error" role="alert">{error}</p>}
    {result && <p className="driver-feedback" role="status">{result}</p>}
  </dialog>;
}
