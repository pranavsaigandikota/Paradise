import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../hooks/useTheme.js";
import { useWakeLock } from "../hooks/useWakeLock.js";
import { useWebSocket } from "../hooks/useWebSocket.js";
import "../styles/beacon.css";

const REFUSED_MSG = "Wrong or missing link: reopen the link printed by npm start (it ends in ?k=…).";
const WAITING_FOR_FIX = {
  state: "",
  acc: "—",
  age: "Waiting for GPS…",
  coords: "",
};

export default function BeaconPage() {
  const [theme, toggleTheme] = useTheme();
  const keepAwake = useWakeLock();

  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState("");
  const [fixView, setFixView] = useState(WAITING_FOR_FIX);

  const gpsRef = useRef(null);
  const watchRef = useRef(null);
  const noteRef = useRef(note);
  noteRef.current = note;

  const wsUrl = useMemo(() => {
    const linkKey = new URLSearchParams(window.location.search).get("k") || "";
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${window.location.host}/ws?role=beacon&k=${encodeURIComponent(linkKey)}`;
  }, []);

  const { connected, refused, send } = useWebSocket({ url: wsUrl });

  useEffect(() => {
    document.title = "Paradise · Beacon";
  }, []);

  const startSharing = useCallback(() => {
    if (!navigator.geolocation) {
      setNote("No GPS in this browser.");
      return;
    }
    setSharing(true);
    setNote("");
    setFixView(WAITING_FOR_FIX);
    gpsRef.current = null;
    if (watchRef.current !== null) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    watchRef.current = navigator.geolocation.watchPosition(
      (p) => {
        gpsRef.current = {
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          acc: p.coords.accuracy,
          time: Date.now(),
        };
        if (noteRef.current.startsWith("GPS error")) setNote("");
      },
      (err) => {
        setNote(`GPS error: ${err.message}`);
        if (err.code === 1) {
          gpsRef.current = null;
          if (watchRef.current !== null) {
            navigator.geolocation.clearWatch(watchRef.current);
            watchRef.current = null;
          }
          setSharing(false);
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );
    keepAwake();
  }, [keepAwake]);

  useEffect(() => {
    startSharing();
    return () => {
      if (watchRef.current !== null) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
    };
  }, [startSharing]);

  useEffect(() => {
    const timer = setInterval(() => {
      const gps = gpsRef.current;
      if (!gps) return;
      const age = Math.max(0, Date.now() - gps.time);
      const state = gps.acc <= 10 ? "ok" : gps.acc <= 100 ? "warn" : "bad";
      setFixView({
        state,
        acc: `±${gps.acc.toFixed(0)} m`,
        age: `Updated ${(age / 1000).toFixed(0)} s ago`,
        coords: `${gps.lat.toFixed(6)}, ${gps.lon.toFixed(6)}`,
      });
      if (gps.acc > 100 && !noteRef.current.startsWith("GPS error")) {
        setNote("Accuracy is very low. iPhone: Settings → Privacy & Security → Location Services → Safari Websites → turn on Precise Location.");
      } else if (noteRef.current.startsWith("Accuracy")) {
        setNote("");
      }
      send({ type: "beacon", lat: gps.lat, lon: gps.lon, acc: gps.acc, age });
    }, 1000);
    return () => clearInterval(timer);
  }, [send]);

  const netText = connected ? "Connected" : refused ? "Wrong link" : "Reconnecting…";
  const netClass = connected ? "pill ok" : "pill bad";

  return (
    <div className="beacon-page">
      <header className="masthead">
        <a className="brand" href="/" aria-label="Paradise, Beacon">
          <span className="brand-word">PAR<em>A</em>DISE</span>
          <span className="sub">Beacon</span>
        </a>
        <div className="masthead-right">
          <span className={netClass} id="net" role="status">{netText}</span>
          <button
            className="icon-button ghost"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} appearance`}
            aria-pressed={theme === "dark"}
            title="Switch appearance"
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
            </svg>
          </button>
        </div>
      </header>

      <main className="pickup" aria-label="Destination phone">
        <div className="pin" aria-hidden="true">
          <svg viewBox="0 0 64 40" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 26h3.5l3.6-8.6A4 4 0 0 1 16.8 15h30.4a4 4 0 0 1 3.7 2.4L54.5 26H58a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-3" />
            <path d="M6 26v5a2 2 0 0 0 2 2h3" />
            <path d="M13 26h38" />
            <circle cx="19" cy="33" r="4" />
            <circle cx="45" cy="33" r="4" />
          </svg>
        </div>
        <h1 className="headline">Waymo pickup</h1>
        <p className="lede">Put this phone where the wearer should walk to. It shares its location with the laptop.</p>

        <section className="intro" id="intro" hidden={sharing} aria-label="Setup">
          <button id="start" className="primary" onClick={startSharing}>
            Share location
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12h14m-5-5 5 5-5 5" />
            </svg>
          </button>
          <p className="hint">Outdoors, with Precise Location on, works best.</p>
        </section>

        <section className="fix" id="fix" hidden={!sharing} data-state={fixView.state || undefined} aria-label="GPS fix">
          <div className="quality-row"><span className="pill" id="quality" aria-hidden="true"></span></div>
          <div className="acc" id="acc" aria-live="polite">{fixView.acc}</div>
          <div className="rows">
            <div><i></i><span>Updated</span><b id="age">{fixView.age}</b></div>
            <div><i></i><span>Location</span><b id="coords">{fixView.coords}</b></div>
          </div>
        </section>

        <section className="note" id="info" role="status" hidden={!note && !refused}>{refused ? REFUSED_MSG : note}</section>

        <p className="foot">Keep this page open</p>
      </main>
    </div>
  );
}
