import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../hooks/useTheme.js";
import { useWakeLock } from "../hooks/useWakeLock.js";
import { useWebSocket } from "../hooks/useWebSocket.js";
import "../styles/eyes.css";

const HEIGHTS = { car: 1.6, truck: 3.0, bus: 3.2, person: 1.7, chair: 0.9, bench: 0.8, "fire hydrant": 0.7 };
const VEHICLE = ["car", "truck", "bus", "motorcycle"];
const MEDIAPIPE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1";
const HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function saveStorage(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

function colorName(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const v = max / 255;
  const s = max ? (max - min) / max : 0;
  if (v < 0.2) return "black";
  if (s < 0.22) return v > 0.66 ? "white" : v > 0.42 ? "silver" : "gray";
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 330) return "red";
  if (h < 40) return v < 0.55 ? "brown" : "orange";
  if (h < 70) return "yellow";
  if (h < 165) return "green";
  if (h < 255) return "blue";
  return "purple";
}

function rearCameraHeading(alpha, beta, gamma) {
  const r = Math.PI / 180;
  const a = alpha * r;
  const b = beta * r;
  const g = gamma * r;
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}

export default function EyesPage() {
  const [theme, toggleTheme] = useTheme();
  const keepAwake = useWakeLock();

  const [focalVal, setFocalVal] = useState(() => readStorage("focal960", "720"));
  const [personHVal, setPersonHVal] = useState(() => readStorage("personH", "1.70"));
  const [camHVal, setCamHVal] = useState(() => readStorage("camH", "1.30"));
  const [calibOpen, setCalibOpen] = useState(() => readStorage("paradise.open.calibration", "") === "1");

  const [tapped, setTapped] = useState(false);
  const [camVisible, setCamVisible] = useState(false);
  const [viewHidden, setViewHidden] = useState(false);
  const [infoText, setInfoText] = useState("");

  const [rows, setRows] = useState({
    net: { text: "Not connected", state: "bad" },
    videoInfo: { text: "Not started", state: "" },
    yoloInfo: { text: "Not started", state: "" },
    handsInfo: { text: "Not started", state: "" },
    voiceInfo: { text: "Tap the screen to turn on", state: "warn" },
    gpsV: { text: "—", state: "" },
    compassV: { text: "—", state: "" },
    tiltV: { text: "—", state: "" },
  });

  const [setupState, setSetupState] = useState({
    hidden: false,
    ready: false,
    pct: 0,
    steps: {
      link: { s: "busy", text: "Connecting…" },
      camera: { s: "busy", text: "Starting…" },
      detect: { s: "busy", text: "Loading…" },
      gps: { s: "busy", text: "Finding GPS…" },
      senses: { s: "tap", text: "Tap the screen" },
    },
  });

  const videoRef = useRef(null);
  const viewRef = useRef(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const tappedRef = useRef(tapped);
  tappedRef.current = tapped;
  const camVisibleRef = useRef(camVisible);
  camVisibleRef.current = camVisible;
  const viewHiddenRef = useRef(viewHidden);
  viewHiddenRef.current = viewHidden;

  const focalRef = useRef(focalVal);
  focalRef.current = focalVal;
  const personHRef = useRef(personHVal);
  personHRef.current = personHVal;
  const camHRef = useRef(camHVal);
  camHRef.current = camHVal;

  const focalNum = () => { const v = Number(focalRef.current); return v > 0 ? v : 720; };
  const personHNum = () => { const v = Number(personHRef.current); return v > 0 ? v : 1.7; };
  const camHNum = () => { const v = Number(camHRef.current); return v > 0 ? v : 1.3; };

  const setRow = useCallback((id, text, state = "") => {
    setRows((prev) => {
      if (prev[id].text === text && prev[id].state === state) return prev;
      return { ...prev, [id]: { text, state } };
    });
  }, []);

  const setupRef = useRef({ detect: 0, readyAt: 0 });
  const inFlightRef = useRef({ n: 0, lastGot: 0 });
  const linkRefusedRef = useRef(false);
  const seqRef = useRef(0);

  const compassRef = useRef({ val: null, at: -Infinity, err: "" });
  const tiltRef = useRef({ val: 0, at: -Infinity });
  const gpsRef = useRef({ val: null, err: "" });
  const camRef = useRef({ on: false, pending: false, stream: null, track: null });
  const sessionRef = useRef(null);
  const yoloRef = useRef({ worker: null, busy: false, scale: 1, boxes: [], objects: [], at: -Infinity, fresh: false });
  const handsRef = useRef({ tracker: null, list: [], at: -Infinity, last: 0, delegate: "" });
  const wantCarsUntilRef = useRef(-Infinity);
  const wantHandsUntilRef = useRef(-Infinity);
  const videoOkUntilRef = useRef(-Infinity);
  const peersRef = useRef(new Map());

  const compassNow = () => (performance.now() - compassRef.current.at < 1000 ? compassRef.current.val : null);
  const tiltNow = () => (performance.now() - tiltRef.current.at < 1000 ? tiltRef.current.val : 0);
  const tiltRad = () => (tiltNow() * Math.PI) / 180;
  const compassNeedsTap = typeof window !== "undefined" && typeof window.DeviceOrientationEvent?.requestPermission === "function";

  const wsUrl = useMemo(() => {
    const linkKey = new URLSearchParams(window.location.search).get("k") || "";
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${window.location.host}/ws?role=eyes&k=${encodeURIComponent(linkKey)}`;
  }, []);

  const snapCanvasRef = useRef(null);
  const cropCanvasRef = useRef(null);
  const miniCanvasRef = useRef(null);
  const tintCanvasRef = useRef(null);

  const wsRefHolder = useRef(null);

  const sendEyes = useCallback(() => {
    const ws = wsRefHolder.current?.current;
    const view = viewRef.current;
    if (ws?.readyState !== 1) return;
    const yolo = yoloRef.current;
    const hands = handsRef.current;
    const gps = gpsRef.current.val;
    ws.send(
      JSON.stringify({
        type: "eyes",
        seq: ++seqRef.current,
        objects: yolo.fresh ? ((yolo.fresh = false), yolo.objects) : undefined,
        frame: view?.width
          ? { w: view.width, h: view.height, focal: focalNum(), camH: camHNum(), pitch: tiltNow() }
          : undefined,
        hands: performance.now() - hands.at < 300 ? hands.list : undefined,
        compass: compassNow(),
        gps: gps && { lat: gps.lat, lon: gps.lon, acc: gps.acc, age: Math.max(0, Date.now() - gps.time) },
      })
    );
  }, []);

  const sendRtc = useCallback((m) => {
    const ws = wsRefHolder.current?.current;
    if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "rtc", ...m }));
  }, []);

  const onRtc = useCallback(
    async ({ page, pc: id, sdp, candidate }) => {
      page = String(page || "");
      id = String(id || "");
      if (!page || !id) return;
      const peers = peersRef.current;
      const peer = peers.get(page);
      if (candidate) {
        if (peer?.id === id) await peer.ready.then(() => peer.pc.addIceCandidate(candidate)).catch(() => {});
        return;
      }
      if (sdp?.type !== "offer" || !camRef.current.track || !window.RTCPeerConnection) return;
      peer?.pc.close();
      if (!peer && peers.size >= 4) {
        const [old, p] = peers.entries().next().value;
        p.pc.close();
        peers.delete(old);
      }
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const ready = pc.setRemoteDescription(sdp);
      peers.set(page, { id, pc, ready });
      pc.onicecandidate = (e) => e.candidate && sendRtc({ page, pc: id, candidate: e.candidate.toJSON() });
      pc.onconnectionstatechange = () => {
        if (!["failed", "closed"].includes(pc.connectionState)) return;
        pc.close();
        if (peers.get(page)?.pc === pc) peers.delete(page);
      };
      await ready;
      const sender = pc.addTrack(camRef.current.track, camRef.current.stream);
      await pc.setLocalDescription(await pc.createAnswer());
      sendRtc({ page, pc: id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      try {
        const p = sender.getParameters();
        p.degradationPreference = "maintain-framerate";
        for (const e of p.encodings || []) {
          e.maxBitrate = 2500000;
          e.maxFramerate = 30;
        }
        await sender.setParameters(p);
      } catch {}
    },
    [sendRtc]
  );

  const sendFrame = useCallback((id, prompt, check) => {
    const video = videoRef.current;
    const ws = wsRefHolder.current?.current;
    if (!video?.videoWidth || ws?.readyState !== 1 || ws.bufferedAmount >= 200_000) return;
    if (!snapCanvasRef.current) snapCanvasRef.current = document.createElement("canvas");
    const snap = snapCanvasRef.current;
    const k = 800 / Math.max(video.videoWidth, video.videoHeight);
    snap.width = Math.round(video.videoWidth * k);
    snap.height = Math.round(video.videoHeight * k);
    snap.getContext("2d").drawImage(video, 0, 0, snap.width, snap.height);
    ws.send(
      JSON.stringify({
        type: "frame",
        to: "server",
        id,
        prompt,
        check,
        w: snap.width,
        h: snap.height,
        image: snap.toDataURL("image/jpeg", 0.7),
        focal: (focalNum() * 800) / 960,
      })
    );
  }, []);

  const { wsRef } = useWebSocket({
    url: wsUrl,
    stallCheckMs: 6000,
    onOpen: () => {
      linkRefusedRef.current = false;
      inFlightRef.current.n = 0;
    },
    onClose: (e) => {
      linkRefusedRef.current = e.code === 4401;
    },
    onMessage: (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === "got") {
        inFlightRef.current.n = Math.max(0, inFlightRef.current.n - 1);
        inFlightRef.current.lastGot = performance.now();
        return;
      }
      if (msg.type === "frame-please") sendFrame(msg.id, msg.prompt, msg.check);
      if (msg.type === "want-cars") wantCarsUntilRef.current = performance.now() + 3000;
      if (msg.type === "want-hands") wantHandsUntilRef.current = performance.now() + 3000;
      if (msg.type === "video-ok") videoOkUntilRef.current = performance.now() + 1500;
      if (msg.type === "rtc") onRtc(msg).catch(() => {});
    },
  });
  wsRefHolder.current = wsRef;

  useEffect(() => {
    document.title = "Paradise · Eyes";
  }, []);

  const startCompass = useCallback(async () => {
    const signal = sessionRef.current;
    if (!signal || signal.aborted) return;
    const D = window.DeviceOrientationEvent;
    if (!D) {
      compassRef.current.err = "Not available";
      return;
    }
    if (typeof D.requestPermission === "function") {
      const refused = () => {
        compassRef.current.err = "Not allowed (motion access)";
      };
      try {
        if ((await D.requestPermission()) !== "granted") return refused();
      } catch {
        return refused();
      }
    }
    if (signal.aborted) return;
    const onOrientation = (e) => {
      if (typeof e.webkitCompassHeading === "number") {
        compassRef.current.val = e.webkitCompassHeading;
        compassRef.current.at = performance.now();
      }
      if (typeof e.beta === "number") {
        tiltRef.current.val = Math.max(-30, Math.min(60, 90 - e.beta));
        tiltRef.current.at = performance.now();
      }
    };
    const onAbsolute = (e) => {
      if (e.alpha !== null) {
        compassRef.current.val = rearCameraHeading(e.alpha, e.beta, e.gamma);
        compassRef.current.at = performance.now();
      }
    };
    window.addEventListener("deviceorientation", onOrientation, { signal });
    window.addEventListener("deviceorientationabsolute", onAbsolute, { signal });
  }, []);

  const startVoice = useCallback(() => {
    const signal = sessionRef.current;
    if (!signal || signal.aborted) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setRow("voiceInfo", "Not available in this browser (use the buttons)", "bad");
      return;
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      const text = e.results[e.results.length - 1][0].transcript.trim();
      setRow("voiceInfo", `Heard “${text}”`, "ok");
      const ws = wsRefHolder.current?.current;
      if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "heard", text }));
    };
    let refused = false;
    rec.onerror = (e) => {
      refused = ["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error);
      setRow("voiceInfo", `${e.error}${refused ? " (off: use the buttons)" : ""}`, refused ? "bad" : "warn");
    };
    let restart;
    rec.onend = () => {
      if (refused) return;
      restart = setTimeout(() => {
        try {
          rec.start();
        } catch {}
        if (rowsRef.current.voiceInfo.state === "warn") setRow("voiceInfo", "Listening", "ok");
      }, 300);
    };
    signal.addEventListener("abort", () => {
      clearTimeout(restart);
      rec.onend = rec.onresult = rec.onerror = null;
      rec.abort();
    }, { once: true });
    try {
      rec.start();
      setRow("voiceInfo", "Listening", "ok");
    } catch (err) {
      setRow("voiceInfo", err.message, "bad");
    }
  }, [setRow]);

  const startHands = useCallback(async (signal) => {
    setRow("handsInfo", "Loading (about 20 MB the first time)…", "warn");
    let tracker = null;
    try {
      const { FilesetResolver, HandLandmarker } = await import(/* @vite-ignore */ `${MEDIAPIPE}/vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${MEDIAPIPE}/wasm`);
      let lastErr;
      for (const delegate of ["GPU", "CPU"]) {
        if (signal.aborted) return;
        try {
          tracker = await HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: HAND_MODEL, delegate },
            runningMode: "VIDEO",
            numHands: 2,
          });
          handsRef.current.delegate = delegate;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!tracker) throw lastErr;
      if (signal.aborted) {
        tracker.close();
        return;
      }
      const warm = document.createElement("canvas");
      warm.width = warm.height = 64;
      tracker.detectForVideo(warm, performance.now());
      handsRef.current.tracker = tracker;
      setRow("handsInfo", `Ready (${handsRef.current.delegate})`, "ok");
    } catch (err) {
      tracker?.close();
      if (!signal.aborted) setRow("handsInfo", `Failed to load (${err?.message || err}): no reach guidance`, "bad");
    }
  }, [setRow]);

  const startCamera = useCallback(async () => {
    const camera = camRef.current;
    const signal = sessionRef.current;
    if (!signal || signal.aborted || camera.on || camera.pending) return;
    camera.pending = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      if (signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      camera.stream = stream;
      camera.track = stream.getVideoTracks()[0];
      try {
        camera.track.contentHint = "motion";
      } catch {}
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      if (signal.aborted) return;
      camera.on = true;
      setCamVisible(true);
      setViewHidden(false);
      startHands(signal);
    } catch (err) {
      if (signal.aborted) return;
      camera.stream?.getTracks().forEach((track) => track.stop());
      camera.stream = camera.track = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setCamVisible(true);
      setViewHidden(true);
      setInfoText(`camera error: ${err.name}\n${err.message}\n(the page must be https; tap the screen to try again)`);
    } finally {
      camera.pending = false;
    }
  }, [startHands]);

  useEffect(() => {
    const onFirstTap = () => {
      if (!tappedRef.current) {
        tappedRef.current = true;
        setTapped(true);
        startVoice();
        if (compassNeedsTap) startCompass();
        keepAwake();
      }
      startCamera();
    };
    document.addEventListener("click", onFirstTap);
    return () => document.removeEventListener("click", onFirstTap);
  }, [compassNeedsTap, keepAwake, startCamera, startCompass, startVoice]);

  useEffect(() => {
    // Boot
    const session = new AbortController();
    sessionRef.current = session.signal;
    const video = videoRef.current;
    let watchId = null;
    if (!navigator.geolocation) {
      gpsRef.current.err = "not available";
    } else {
      watchId = navigator.geolocation.watchPosition(
        (p) => {
          gpsRef.current.val = {
            lat: p.coords.latitude,
            lon: p.coords.longitude,
            acc: p.coords.accuracy,
            time: Date.now(),
          };
          gpsRef.current.err = "";
        },
        (err) => {
          gpsRef.current.err = err.message;
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
      );
    }

    setRow("yoloInfo", "Loading (about 30 MB the first time)…", "warn");
    let worker;
    try {
      worker = new Worker("/yolo-worker.js", { type: "module" });
    } catch (err) {
      setRow("yoloInfo", `Failed to start: ${err.message}`, "bad");
    }
    yoloRef.current.worker = worker;
    const onYoloMessage = ({ data }) => {
      if (data.type === "progress") {
        setupRef.current.detect = data.total ? data.loaded / data.total : 0;
        const mb = (n) => (n / 1048576).toFixed(0);
        setRow("yoloInfo", data.total ? `Downloading ${mb(data.loaded)} of ${mb(data.total)} MB` : "Downloading…", "warn");
      } else if (data.type === "status") {
        setupRef.current.detect = 1;
        setRow("yoloInfo", data.text, "warn");
      } else if (data.type === "ready") {
        setRow("yoloInfo", `Ready (${data.backend})`, "ok");
      } else if (data.type === "error") {
        setRow("yoloInfo", `Failed to load: ${data.message}`, "bad");
      } else {
        const yolo = yoloRef.current;
        yolo.busy = false;
        const video = videoRef.current;
        const view = viewRef.current;
        if (!view) return;
        const s = yolo.scale;
        const f = focalNum();
        const W = view.width;
        const H = view.height;
        HEIGHTS.person = personHNum();

        if (!tintCanvasRef.current) {
          tintCanvasRef.current = document.createElement("canvas");
          tintCanvasRef.current.width = tintCanvasRef.current.height = 16;
        }
        const tintCtx = tintCanvasRef.current.getContext("2d", { willReadFrequently: true });
        const vehicleColor = (b) => {
          if (!video?.videoWidth) return null;
          const k = view.width / video.videoWidth;
          const w = b.x2 - b.x1;
          const h = b.y2 - b.y1;
          if (w < 24 || h < 16) return null;
          tintCtx.drawImage(video, (b.x1 + 0.2 * w) / k, (b.y1 + 0.5 * h) / k, (0.6 * w) / k, (0.3 * h) / k, 0, 0, 16, 16);
          const px = tintCtx.getImageData(0, 0, 16, 16).data;
          const votes = {};
          for (let i = 0; i < px.length; i += 4) {
            const c = colorName(px[i], px[i + 1], px[i + 2]);
            votes[c] = (votes[c] || 0) + 1;
          }
          return Object.entries(votes).reduce((a, c) => (c[1] > a[1] ? c : a))[0];
        };

        const distanceOf = (b) => {
          const bySize = HEIGHTS[b.label] ? (f * HEIGHTS[b.label]) / (b.y2 - b.y1) : Infinity;
          const below = Math.min(b.y2, H) - H / 2;
          const down = tiltRad() + Math.atan(below / f);
          const byGround = down > 0.02 ? camHNum() / Math.tan(down) : Infinity;
          const d = Math.min(bySize, byGround);
          return Number.isFinite(d) ? Math.round(d * 100) / 100 : null;
        };

        yolo.boxes = data.boxes.map((b) => ({ ...b, x1: b.x1 * s, y1: b.y1 * s, x2: b.x2 * s, y2: b.y2 * s }));
        for (const b of yolo.boxes) {
          if (VEHICLE.includes(b.label)) b.color = vehicleColor(b);
        }
        yolo.objects = yolo.boxes.map((b) => ({
          label: b.label,
          ...(b.color ? { color: b.color } : {}),
          score: Math.round(b.score * 100) / 100,
          angle: (Math.atan(((b.x1 + b.x2) / 2 - W / 2) / f) * 180) / Math.PI,
          distance: distanceOf(b),
          box: [b.x1 / W, b.y1 / H, b.x2 / W, b.y2 / H].map((v) => Math.round(v * 1000) / 1000),
        }));
        yolo.at = performance.now();
        yolo.fresh = true;
        setRow("yoloInfo", data.error || `${data.backend} · ${data.ms.toFixed(0)} ms a frame`, data.error ? "warn" : "ok");
        sendEyes();
      }
    };
    if (worker) {
      worker.onerror = (e) => setRow("yoloInfo", `Failed: ${e.message || "see console"}`, "bad");
      worker.onmessage = onYoloMessage;
    }

    keepAwake();
    const cameraStart = setTimeout(startCamera, 0);
    if (!compassNeedsTap) startCompass();

    return () => {
      session.abort();
      clearTimeout(cameraStart);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      worker?.terminate();
      camRef.current.stream?.getTracks().forEach((t) => t.stop());
      camRef.current = { on: false, pending: false, stream: null, track: null };
      if (video) video.srcObject = null;
      handsRef.current.tracker?.close();
      handsRef.current.tracker = null;
      for (const { pc } of peersRef.current.values()) pc.close();
      peersRef.current.clear();
    };
  }, [compassNeedsTap, keepAwake, sendEyes, setRow, startCamera, startCompass]);

  // Camera preview & overlay loop
  useEffect(() => {
    let rafId = 0;
    let lastDraw = 0;

    const loop = (now) => {
      rafId = requestAnimationFrame(loop);
      const video = videoRef.current;
      const view = viewRef.current;
      if (!video || !view || now - lastDraw < 30 || !video.videoWidth) return;
      lastDraw = now;
      const ctx = view.getContext("2d");
      const k = 960 / Math.max(video.videoWidth, video.videoHeight);
      const W = Math.round(video.videoWidth * k);
      const H = Math.round(video.videoHeight * k);
      if (view.width !== W || view.height !== H) {
        view.width = W;
        view.height = H;
      }
      ctx.drawImage(video, 0, 0, W, H);

      const yolo = yoloRef.current;
      if (yolo.worker && !yolo.busy) {
        yolo.busy = true;
        createImageBitmap(video).then(
          (bitmap) => {
            yolo.scale = W / bitmap.width;
            yolo.worker.postMessage({ bitmap, minScore: 0.35 }, [bitmap]);
          },
          () => {
            yolo.busy = false;
          }
        );
      }

      const hands = handsRef.current;
      if (hands.tracker && performance.now() < wantHandsUntilRef.current && now - hands.last > 45) {
        hands.last = now;
        const t0 = performance.now();
        try {
          const found = hands.tracker.detectForVideo(video, now);
          const r3 = (v) => Math.round(v * 1000) / 1000;
          hands.list = found.landmarks.map((L) => {
            const mid = (ids) => [
              r3(ids.reduce((s, i) => s + L[i].x, 0) / ids.length),
              r3(ids.reduce((s, i) => s + L[i].y, 0) / ids.length),
            ];
            return {
              tip: mid([8, 12]),
              index: mid([8]),
              palm: mid([0, 5, 9, 13, 17]),
              width: Math.round(Math.hypot((L[5].x - L[17].x) * W, (L[5].y - L[17].y) * H)),
            };
          });
          hands.at = performance.now();
          setRow("handsInfo", `${hands.list.length} in view · ${(hands.at - t0).toFixed(0)} ms`, "ok");
          sendEyes();
        } catch {}
      }

      const rr = (x, y, w, h, r) => (ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h));
      ctx.lineJoin = "round";
      if (performance.now() - yolo.at < 1500) {
        ctx.font = "600 22px -apple-system, system-ui, sans-serif";
        for (const b of yolo.boxes) {
          ctx.strokeStyle = ctx.fillStyle = "#3d95ff";
          ctx.lineWidth = 4;
          ctx.beginPath();
          rr(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1, 10);
          ctx.stroke();
          const text = `${b.color ? `${b.color} ` : ""}${b.label} ${Math.round(b.score * 100)}%`;
          const w = ctx.measureText(text).width + 16;
          const ty = b.y1 - 36 >= 0 ? b.y1 - 36 : b.y1 + 4;
          ctx.beginPath();
          rr(b.x1, ty, w, 32, 8);
          ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.fillText(text, b.x1 + 8, ty + 23);
        }
      }
      if (performance.now() - hands.at < 300) {
        ctx.fillStyle = "#ff2d92";
        for (const h of hands.list) {
          ctx.beginPath();
          ctx.arc(h.tip[0] * W, h.tip[1] * H, 12, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W / 2, 0);
      ctx.lineTo(W / 2, H);
      ctx.stroke();

      const sign = (a) => `${a >= 0 ? "+" : ""}${a.toFixed(0)}°`;
      const lines =
        performance.now() - yolo.at < 1500
          ? yolo.objects.map(
              (o) => `${o.label} ${Math.round(o.score * 100)}%  ${sign(o.angle)}${o.distance ? `  ${o.distance.toFixed(1)} m` : ""}`
            )
          : [];
      setInfoText(lines.join("\n") || "nothing found");
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [sendEyes, setRow]);

  // Periodic intervals: setup, sensors, car crops, preview frames, WebRTC status, eyes updates
  useEffect(() => {
    const pictureRoom = (limit) => {
      const ws = wsRefHolder.current?.current;
      const inf = inFlightRef.current;
      if (inf.n && performance.now() - inf.lastGot > 3000) inf.n = 0;
      return inf.n < 2 && ws?.readyState === 1 && ws.bufferedAmount < limit;
    };
    const sentPicture = () => {
      const inf = inFlightRef.current;
      if (!inf.n) inf.lastGot = performance.now();
      inf.n++;
    };

    const setupTimer = setInterval(() => {
      const r = rowsRef.current;
      const link = r.net.state === "ok";
      const cam = (videoRef.current?.videoWidth || 0) > 0;
      const camFail = viewHiddenRef.current && camVisibleRef.current;
      const det = r.yoloInfo.state;
      const detOk = det === "ok";
      const gps = r.gpsV.state;
      const gpsOk = gps === "ok" || (gps === "warn" && /±/.test(r.gpsV.text));
      const compassOk = r.compassV.state === "ok";
      const voiceOk = r.voiceInfo.state === "ok" || r.voiceInfo.state === "bad";
      const isTapped = tappedRef.current;

      const p =
        0.15 * Number(link) +
        0.15 * Number(cam) +
        0.45 * (detOk ? 1 : 0.9 * setupRef.current.detect) +
        0.1 * Number(gpsOk) +
        0.075 * Number(compassOk) +
        0.075 * Number(voiceOk);
      const pct = Math.round(p * 100);
      const ready = link && cam && detOk && compassOk;
      if (ready && !setupRef.current.readyAt) setupRef.current.readyAt = performance.now();
      if (!ready) setupRef.current.readyAt = 0;
      const hidden = ready && performance.now() - setupRef.current.readyAt > 2500;

      setSetupState({
        hidden,
        ready,
        pct,
        steps: {
          link: {
            s: link ? "ok" : linkRefusedRef.current ? "bad" : "busy",
            text: link ? "Connected" : linkRefusedRef.current ? "Old link: reopen the new one" : "Connecting…",
          },
          camera: {
            s: cam ? "ok" : camFail ? "bad" : "busy",
            text: cam ? "Live" : camFail ? "Not allowed: tap to retry" : "Starting…",
          },
          detect: {
            s: detOk ? "ok" : det === "bad" ? "bad" : "busy",
            text: detOk ? "Ready" : det === "bad" ? "Failed: reload the page" : r.yoloInfo.text.replace(/^Loading.*/, "Loading…"),
          },
          gps: {
            s: gpsOk ? "ok" : gps === "bad" ? "bad" : "busy",
            text: gpsOk ? r.gpsV.text.split(",")[0] : gps === "bad" ? r.gpsV.text : "Finding GPS…",
          },
          senses: {
            s: compassOk && voiceOk ? "ok" : !isTapped ? "tap" : "busy",
            text:
              compassOk && voiceOk
                ? r.voiceInfo.state === "ok"
                  ? "On"
                  : "Compass on, voice off"
                : !isTapped
                ? "Tap the screen"
                : compassOk
                ? "Voice starting…"
                : "Compass starting…",
          },
        },
      });
    }, 250);

    let carTurn = 0;
    const sensorTimer = setInterval(() => {
      const gps = gpsRef.current.val;
      const gpsError = gpsRef.current.err;
      setRow("gpsV", gps ? `±${gps.acc.toFixed(0)} m` : gpsError || "Waiting…", gps ? (gps.acc <= 20 ? "ok" : "warn") : gpsError ? "bad" : "warn");
      const c = compassNow();
      const needTap = !tappedRef.current && compassNeedsTap;
      setRow(
        "compassV",
        c !== null ? `${c.toFixed(0)}°` : compassRef.current.err || (needTap ? "Tap the screen to turn on" : compassRef.current.val === null ? "Waiting…" : "Not updating"),
        c !== null ? "ok" : compassRef.current.err ? "bad" : "warn"
      );
      const t = performance.now() - tiltRef.current.at < 1000;
      setRow(
        "tiltV",
        t ? `${Math.abs(tiltRef.current.val).toFixed(0)}° ${tiltRef.current.val >= 0 ? "down" : "up"}` : compassRef.current.err || "Waiting…",
        t ? (tiltRef.current.val >= 0 && tiltRef.current.val <= 40 ? "ok" : "warn") : compassRef.current.err ? "bad" : "warn"
      );

      const live = [...peersRef.current.values()].filter((p) => p.pc.connectionState === "connected").length;
      const ok = performance.now() < videoOkUntilRef.current;
      setRow(
        "videoInfo",
        !camRef.current.track
          ? "No camera yet"
          : !window.RTCPeerConnection
          ? "No WebRTC here: small frames instead"
          : ok
          ? `Live to the laptop${live > 1 ? ` (${live} pages)` : ""}`
          : live
          ? "Connected, starting…"
          : "Connecting… (small frames meanwhile)",
        ok ? "ok" : "warn"
      );

      const ws = wsRefHolder.current?.current;
      const up = ws?.readyState === 1;
      setRow(
        "net",
        up
          ? `Connected · ${seqRef.current} updates`
          : linkRefusedRef.current
          ? "Wrong or missing link: reopen the link printed by npm start"
          : "Not connected (reconnecting…)",
        up ? "ok" : "bad"
      );
    }, 500);

    const carsTimer = setInterval(() => {
      const video = videoRef.current;
      const view = viewRef.current;
      const yolo = yoloRef.current;
      const ws = wsRefHolder.current?.current;
      if (!video?.videoWidth || !view || performance.now() > wantCarsUntilRef.current || performance.now() - yolo.at > 600 || !pictureRoom(64_000)) return;
      const k = view.width / video.videoWidth;
      const cars = yolo.boxes
        .map((b, i) => ({ b, o: yolo.objects[i] }))
        .filter(({ b }) => ["car", "truck", "bus"].includes(b.label) && b.x2 - b.x1 > 40)
        .sort((p, q) => (q.b.x2 - q.b.x1) * (q.b.y2 - q.b.y1) - (p.b.x2 - p.b.x1) * (p.b.y2 - p.b.y1));
      if (!cars.length) return;
      const start = (carTurn++ * 3) % cars.length;
      const picked = [...cars.slice(start), ...cars.slice(0, start)].slice(0, 3);
      if (!cropCanvasRef.current) {
        cropCanvasRef.current = document.createElement("canvas");
        cropCanvasRef.current.width = cropCanvasRef.current.height = 224;
      }
      const crop = cropCanvasRef.current;
      sentPicture();
      ws.send(
        JSON.stringify({
          type: "cars",
          to: "server",
          compass: compassNow(),
          cars: picked.map(({ b, o }) => {
            const w = b.x2 - b.x1;
            const h = b.y2 - b.y1;
            const x1 = Math.max(0, b.x1 - 0.05 * w);
            const x2 = Math.min(view.width, b.x2 + 0.05 * w);
            const y1 = Math.max(0, b.y1 - 0.35 * h);
            const y2 = Math.min(view.height, b.y2);
            crop.getContext("2d").drawImage(video, x1 / k, y1 / k, (x2 - x1) / k, (y2 - y1) / k, 0, 0, 224, 224);
            return { image: crop.toDataURL("image/jpeg", 0.85), angle: o.angle, distance: o.distance, box: o.box };
          }),
        })
      );
    }, 500);

    const previewTimer = setInterval(() => {
      const video = videoRef.current;
      const view = viewRef.current;
      const yolo = yoloRef.current;
      const ws = wsRefHolder.current?.current;
      if (!video?.videoWidth || !view || performance.now() < videoOkUntilRef.current) return;
      if (!pictureRoom(32_000)) return;
      if (!miniCanvasRef.current) miniCanvasRef.current = document.createElement("canvas");
      const mini = miniCanvasRef.current;
      const k = 360 / Math.max(video.videoWidth, video.videoHeight);
      mini.width = Math.round(video.videoWidth * k);
      mini.height = Math.round(video.videoHeight * k);
      mini.getContext("2d").drawImage(video, 0, 0, mini.width, mini.height);
      const recent = performance.now() - yolo.at < 1000;
      sentPicture();
      ws.send(
        JSON.stringify({
          type: "preview",
          to: "server",
          image: mini.toDataURL("image/jpeg", 0.6),
          cam: { focal: (focalNum() * 360) / 960, camH: camHNum(), pitch: tiltNow() },
          boxes: recent
            ? yolo.boxes.map((b, i) => ({
                label: b.label,
                color: b.color,
                angle: yolo.objects[i].angle,
                distance: yolo.objects[i].distance,
                x1: b.x1 / view.width,
                y1: b.y1 / view.height,
                x2: b.x2 / view.width,
                y2: b.y2 / view.height,
              }))
            : [],
        })
      );
    }, 250);

    const eyesTimer = setInterval(sendEyes, 100);

    return () => {
      clearInterval(setupTimer);
      clearInterval(sensorTimer);
      clearInterval(carsTimer);
      clearInterval(previewTimer);
      clearInterval(eyesTimer);
    };
  }, [compassNeedsTap, sendEyes, setRow]);

  const handleCalibrate = () => {
    const yolo = yoloRef.current;
    const people = yolo.boxes.filter((b) => b.label === "person");
    if (!people.length || performance.now() - yolo.at > 1500) {
      alert("Point the camera at the person first (whole body in view).");
      return;
    }
    const tallest = Math.max(...people.map((b) => b.y2 - b.y1));
    const f = String(Math.round((tallest * 3.0) / personHNum()));
    setFocalVal(f);
    saveStorage("focal960", f);
  };

  return (
    <div className="eyes-page">
      <header className="top">
        <a className="brand" href="/" aria-label="Paradise, Eyes">
          <span className="brand-word">Paradise</span>
          <span className="sub">Eyes</span>
        </a>
        <div className="top-actions">
          <span className="link" aria-hidden="true">
            <i></i>
            <span className="off">Offline</span>
            <span className="on">Laptop</span>
          </span>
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

      <section className="hero" aria-label="Chest phone">
        <h1 className="head when-off">Turning on your eyes.</h1>
        <h1 className="head when-on">Watching the road.</h1>
        <p className="lede when-off">Camera, location, compass and microphone for the wearer. Mount it, start it, leave it running.</p>
      </section>

      <main className="stack">
        <section
          className={`setup card${setupState.ready ? " done" : ""}`}
          id="setup"
          hidden={setupState.hidden}
          aria-label="Setup"
          aria-live="polite"
        >
          <div className="setup-head">
            <h2 id="setupTitle">{setupState.ready ? "All set" : "Getting ready"}</h2>
            <span className="setup-pct" id="setupPct">{setupState.ready ? "Ready" : `${setupState.pct}%`}</span>
          </div>
          <div
            className="bar"
            role="progressbar"
            aria-labelledby="setupTitle"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={setupState.ready ? 100 : setupState.pct}
            id="setupBar"
            style={{ "--p": `${setupState.ready ? 100 : setupState.pct}%` }}
          >
            <i></i>
          </div>
          <ol className="steps">
            <li data-step="link" data-s={setupState.steps.link.s}><i className="ic"></i><b>Laptop</b><span>{setupState.steps.link.text}</span></li>
            <li data-step="camera" data-s={setupState.steps.camera.s}><i className="ic"></i><b>Camera</b><span>{setupState.steps.camera.text}</span></li>
            <li data-step="detect" data-s={setupState.steps.detect.s}><i className="ic"></i><b>Object detection</b><span>{setupState.steps.detect.text}</span></li>
            <li data-step="gps" data-s={setupState.steps.gps.s}><i className="ic"></i><b>Location</b><span>{setupState.steps.gps.text}</span></li>
            <li data-step="senses" data-s={setupState.steps.senses.s}><i className="ic"></i><b>Compass &amp; voice</b><span>{setupState.steps.senses.text}</span></li>
          </ol>
        </section>

        <section className="intro" id="intro" hidden={tapped} aria-label="Turn on compass and voice">
          <button id="start" className="primary big">Tap anywhere to turn on compass &amp; voice</button>
          <p className="hint muted">The camera and GPS are already on. iPhones only allow the compass and the microphone after a tap.</p>
        </section>

        <figure className="plate card" id="camera" hidden={!camVisible}>
          <div className="frame">
            <canvas ref={viewRef} id="view" hidden={viewHidden} aria-label="Chest camera view"></canvas>
            <span className="live-state">
              <i></i>
              <span className="live-text">Live</span>
              <span className="off-text">No camera</span>
            </span>
          </div>
          <figcaption className="plate-foot">Chest camera</figcaption>
          <div className="seen">
            <span className="label muted">In view</span>
            <div id="info" className="mono" aria-live="polite">{infoText}</div>
          </div>
        </figure>

        <section className="card">
          <span className="label muted">Heading</span>
          <div className="heading-display" data-state={rows.compassV.state || ""}>
            <b id="compassV" className="num">{rows.compassV.text}</b>
            <svg className="arrow" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 4v13M12 4l-4.5 4.5M12 4l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </section>

        <section className="card" aria-label="Status">
          <h2>Status</h2>
          <div className="rows">
            <div className="row-net" data-state={rows.net.state}><i></i><span>Laptop</span><b id="net">{rows.net.text}</b></div>
            <div data-state={rows.videoInfo.state}><i></i><span>Video</span><b id="videoInfo">{rows.videoInfo.text}</b></div>
            <div data-state={rows.yoloInfo.state}><i></i><span>Objects</span><b id="yoloInfo">{rows.yoloInfo.text}</b></div>
            <div data-state={rows.handsInfo.state}><i></i><span>Hands</span><b id="handsInfo">{rows.handsInfo.text}</b></div>
            <div data-state={rows.voiceInfo.state}><i></i><span>Voice</span><b id="voiceInfo">{rows.voiceInfo.text}</b></div>
            <div data-state={rows.gpsV.state}><i></i><span>GPS</span><b id="gpsV" className="num">{rows.gpsV.text}</b></div>
            <div data-state={rows.tiltV.state}><i></i><span>Tilt</span><b id="tiltV" className="num">{rows.tiltV.text}</b></div>
          </div>
        </section>

        <section aria-label="For the team">
          <details
            className="card"
            data-key="calibration"
            open={calibOpen}
            onToggle={(e) => {
              const open = e.currentTarget.open;
              setCalibOpen(open);
              saveStorage("paradise.open.calibration", open ? "1" : "");
            }}
          >
            <summary><span>Calibration</span><span className="summary-hint">For distances</span></summary>
            <div className="body">
              <p className="intro-copy">Distances to people and cars are measured from these. To calibrate, have someone stand exactly 3.00 m away, whole body in view.</p>
              <div className="field">
                <label htmlFor="focal">Focal length (px)</label>
                <input
                  id="focal"
                  type="number"
                  step="1"
                  inputMode="numeric"
                  value={focalVal}
                  onChange={(e) => {
                    setFocalVal(e.target.value);
                    saveStorage("focal960", e.target.value);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="personH">Person height (m)</label>
                <input
                  id="personH"
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={personHVal}
                  onChange={(e) => {
                    setPersonHVal(e.target.value);
                    saveStorage("personH", e.target.value);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="camH">Chest height (m)</label>
                <input
                  id="camH"
                  type="number"
                  step="0.05"
                  inputMode="decimal"
                  value={camHVal}
                  onChange={(e) => {
                    setCamHVal(e.target.value);
                    saveStorage("camH", e.target.value);
                  }}
                />
              </div>
              <button id="calib" className="ghost" onClick={handleCalibrate}>Calibrate at 3.00 m</button>
            </div>
          </details>
        </section>
      </main>

      <p className="footnote muted">Keep this page open while you walk.</p>
      <video ref={videoRef} id="video" playsInline muted style={{ display: "none" }}></video>
    </div>
  );
}
