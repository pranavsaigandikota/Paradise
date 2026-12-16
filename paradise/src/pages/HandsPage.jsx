import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ARRIVE,
  AVOID_AT,
  BEACON_CAR_RANGE,
  DECLINATION,
  DEFAULT_NEAR_APPARENT,
  DEFAULT_SIZE_M,
  HANDLE_RANGE,
  HANDLE_WIDTH,
  LOOK,
  NEAR_APPARENT,
  OBSTACLE_HOLD,
  PLACES,
  REGION_LEFT_MAX,
  REGION_RIGHT_MIN,
  REGION_WORDS,
  NEAR_RATIO_MIN,
  FAR_RATIO_MAX,
  ROUTE_AHEAD,
  ROUTE_CORNER,
  ROUTE_EVERY,
  ROUTE_NEAR,
  ROUTE_OFF,
  ROUTER,
  SCAN_LINED,
  SCAN_STOPS,
  SEEK,
  SHOULDERS,
  SIZE_M,
  VEHICLES,
  WAYMO_FAR,
  WAYMO_NEAR,
  WAYMO_SURE,
} from "../constants/guidance.js";
import { useJoyCon } from "../hooks/useJoyCon.js";
import { useWebSocket } from "../hooks/useWebSocket.js";
import { bearingDeg, capital, clamp, deg, distanceM, rad, to360, wrap180 } from "../utils/geo.js";
import {
  ARMED_FOR,
  COMMAND_WAIT,
  IGNORED,
  NOT_A_THING,
  REPEAT,
  STOP,
  VAGUE,
  VERB,
  afterLastWake,
  cleanThing,
  plain,
  thingFields,
  unwake,
  wakeWord,
  words,
} from "../utils/voiceGrammar.js";
import "../styles/dashboard.css";

const CHOICES = [{ name: "Waymo" }, ...PLACES];
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];
const RIDE = {
  requested: "Ride requested…",
  here: "Your Waymo has arrived: guiding you to it",
  found: "Waymo found by the camera",
  door: "At the door",
};
const RIDE_STEPS = ["requested", "here", "found", "door"];
const SOURCES = {
  gps: "by GPS",
  route: "by GPS, along the walking route",
  object: "to the car, by camera",
  handle: "to the door handle",
  thing: "by camera",
  test: "indoor test",
};
const GUIDE_STATES = [
  [/^STOP/, "stop"],
  [/^(?:TURN|SCANNING|GO AROUND)/, "turn"],
  [/^APPROACHING/, "go"],
  [/^(?:ARRIVED|AT THE CAR|TOUCHING)/, "done"],
  [/^(?:REACH|THINKING|CHECKING)/, "reach"],
  [/^(?:NO |NOT FOUND|CAN'T FIND)/, "warn"],
];
const EXPLAIN = { APPROACHING: "Facing it: walk forward", ARRIVED: "Within the arrival radius" };
const SAY_AGAIN = 8000;
const SAY_WAIT = 4000;
const REACH = false;
const KNUCKLES = 0.08;
const ALMOST_CENTER_FRAC = 0.15;
const SCENE_FOV = 20.5;
const SCENE_RINGS = [0.5, 1, 2, 3, 5, 10, 20, 50, 100, 200, 500];
const RED = "#ff5f57";
const GREEN = "#3ad6d0";
const YELLOW = "#ffb547";
const WHITE = "rgba(238, 243, 248, 0.85)";

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const rgba = (hex, a) => {
  const n = parseInt(String(hex).slice(1, 7), 16) || 0;
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

function locate(box, label) {
  const cx = (box[0] + box[2]) / 2;
  const apparent = Math.max(box[2] - box[0], box[3] - box[1]);
  const ratio = apparent / (NEAR_APPARENT[label] ?? DEFAULT_NEAR_APPARENT);
  return {
    region: cx < REGION_LEFT_MAX ? "left" : cx > REGION_RIGHT_MIN ? "right" : "center",
    distance: ratio >= NEAR_RATIO_MIN ? "near" : ratio <= FAR_RATIO_MAX ? "far" : "medium",
    ratio,
  };
}

function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i);
}

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveStorage(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

export default function HandsPage() {
  // Settings state
  const [amp, setAmp] = useState(0.7);
  const [margin, setMargin] = useState(12);
  const [arrive, setArrive] = useState(6);
  const [stopDist, setStopDist] = useState(0.8);
  const [depthOn, setDepthOn] = useState(true);
  const [aiOn, setAiOn] = useState(() => readStorage("paradise.gemini", "on") !== "off");
  const [voiceOn, setVoiceOn] = useState(() => readStorage("paradise.voice", "on") !== "off");
  const [anyCar, setAnyCar] = useState(false);
  const [routeOn, setRouteOn] = useState(true);
  const [findText, setFindText] = useState("");

  const [openDetails, setOpenDetails] = useState(() => ({
    settings: readStorage("paradise.open.settings", "") === "1",
    testing: readStorage("paradise.open.testing", "") === "1",
    details: readStorage("paradise.open.details", "") === "1",
  }));

  // Live settings refs for 50ms loop
  const ampRef = useRef(amp); ampRef.current = amp;
  const marginRef = useRef(margin); marginRef.current = margin;
  const arriveRef = useRef(arrive); arriveRef.current = arrive;
  const stopDistRef = useRef(stopDist); stopDistRef.current = stopDist;
  const depthOnRef = useRef(depthOn); depthOnRef.current = depthOn;
  const aiOnRef = useRef(aiOn); aiOnRef.current = aiOn;
  const voiceOnRef = useRef(voiceOn); voiceOnRef.current = voiceOn;
  const anyCarRef = useRef(anyCar); anyCarRef.current = anyCar;
  const routeOnRef = useRef(routeOn); routeOnRef.current = routeOn;

  const sceneCanvasRef = useRef(null);
  const feedCanvasRef = useRef(null);
  const feedVideoRef = useRef(null);
  const chooseRef = useRef(null);

  const {
    joyLRef,
    joyRRef,
    joyStatus,
    connectionHelp,
    wristL,
    wristR,
    buzzLog,
    connect: connectJoyConClick,
    playPattern,
    repeat,
    silenceWrists,
    clearPresses,
  } = useJoyCon({
    ampRef,
    onChoose: (n) => chooseRef.current?.(n),
  });

  // UI state driven by showStatus
  const [ui, setUi] = useState({
    inControl: true,
    guideState: "idle",
    guidePict: "idle",
    dialTurn: "0deg",
    guidanceState: "Standing by",
    guideHead: "Ready",
    guideDetail: "Choose a destination or find an object to begin.",
    heardVisible: false,
    heardText: "",
    sceneNote: "Waiting for the chest camera",
    modeV: "Nothing yet",
    modeS: "",
    distV: "—",
    distS: "",
    obsV: "None",
    obsS: "",
    obsAlert: false,
    feedLive: false,
    phoneClass: "dev",
    beaconClass: "dev",
    beaconTitle: "Beacon phone (where the Waymo is)",
    rideVisible: false,
    rideText: "",
    rideStepIdx: -1,
    scanVisible: false,
    aiMeantVisible: false,
    aiMeantText: "",
    ringVisible: false,
    ringLive: false,
    ringLooked: 0,
    ringCurrent: 0,
    ringHub: "",
    aiPick: "",
    aiWhy: "",
    infoText: "…",
    activeChoiceIdx: -1,
  });
  const uiJsonRef = useRef("");

  // Mutable guidance engine state
  const gRef = useRef({
    mode: null,
    inControl: true,
    heading: null,
    headingAt: -Infinity,
    lastEyes: -Infinity,
    wearer: null,
    beacon: null,
    cam: null,
    lastCar: null,
    obstacle: null,
    latestObjects: [],
    latestObjectsAt: -Infinity,
    lastFrame: null,
    serverBuild: null,
    waymoSeen: null,
    waymoBest: null,
    waymoBoxes: [],
    finder: { waiting: null, nextId: 0, retryAt: 0, info: "idle" },
    seek: {
      waiting: null, nextId: 0, sentAt: -Infinity, lastPreview: -Infinity,
      presence: [], everSeen: false, raw: null, streak: 0, region: null,
      distance: null, lostAt: null, box: null, info: "idle",
    },
    aiAsk: { nextId: 0, meant: null, info: "not asked yet" },
    scan: null,
    shownScan: null,
    route: null,
    routeAsk: { at: -Infinity, busy: false, info: "—" },
    onTarget: false,
    arrived: false,
    nextPulse: 0,
    connectedBuzzed: false,
    obstacleNext: 0,
    echoUntil: 0,
    detour: null,
    depthAround: null,
    detourAt: -Infinity,
    rideStage: "",
    distanceShown: "—",
    distanceBy: "",
    sceneAim: null,
    arriveAsk: { waiting: null, nextId: 0, stepUntil: 0, yes: false, calls: 0, off: "", info: "—" },
    reach: { startAt: 0, next: 0, touched: false, view: null },
    handsSeen: null,
    dialTurn: 0,
    task: { at: 0, done: 0 },
    armedUntil: 0,
    heard: null,
    commandAsk: { nextId: 0, waiting: null, info: "none yet" },
    narrator: { queue: [], job: null, nextId: 0, said: new Map(), info: "nothing said yet" },
    depthSeen: { at: -Infinity },
    blockedRuns: 0,
    depthAsk: { waiting: false, at: -Infinity },
    feedBoxes: [],
    feedBoxesAt: -Infinity,
    previewAt: -Infinity,
    previewCam: null,
    feedImg: null,
    rtcPage: Math.random().toString(36).slice(2, 10),
    rtc: { pc: null, id: "", n: 0, at: -Infinity, frameAt: -Infinity, time: -1, answered: null, info: "—" },
    grabCanvas: null,
  });

  const wsUrl = useMemo(() => {
    const linkKey = new URLSearchParams(window.location.search).get("k") || "";
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${window.location.host}/ws?role=hands${linkKey ? `&k=${encodeURIComponent(linkKey)}` : ""}`;
  }, []);

  const wsRefHolder = useRef(null);
  const sendWs = useCallback((msg) => {
    const ws = wsRefHolder.current?.current;
    if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
  }, []);

  // Narrator helpers
  const hush = useCallback(() => {
    const n = gRef.current.narrator;
    n.queue.length = 0;
    const job = n.job;
    n.job = null;
    if (!job) return;
    clearTimeout(job.timer);
    job.audio?.pause();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  }, []);

  const speakNextRef = useRef(null);
  const browserVoice = useCallback((job, why) => {
    const n = gRef.current.narrator;
    if (n.job !== job || job.started) return;
    job.started = true;
    clearTimeout(job.timer);
    n.info = `"${job.text}" · browser voice (${why})`;
    if (!("speechSynthesis" in window)) return job.done();
    const u = (job.utterance = new SpeechSynthesisUtterance(job.text));
    u.onend = u.onerror = job.done;
    speechSynthesis.speak(u);
    job.timer = setTimeout(job.done, 15000);
  }, []);

  const speakNext = useCallback(() => {
    const n = gRef.current.narrator;
    if (n.job || !n.queue.length) return;
    const job = (n.job = { id: ++n.nextId, text: n.queue.shift(), started: false, audio: null });
    job.done = () => {
      if (n.job !== job) return;
      clearTimeout(job.timer);
      n.job = null;
      job.audio?.pause();
      if (job.utterance) speechSynthesis.cancel();
      speakNextRef.current?.();
    };
    const ws = wsRefHolder.current?.current;
    if (ws?.readyState !== 1) return browserVoice(job, "no server");
    ws.send(JSON.stringify({ type: "say", to: "server", id: job.id, text: job.text }));
    job.timer = setTimeout(() => browserVoice(job, `no audio in ${SAY_WAIT / 1000} s`), SAY_WAIT);
  }, [browserVoice]);
  speakNextRef.current = speakNext;

  const narrate = useCallback(
    (text, freshFlag) => {
      const g = gRef.current;
      if (!voiceOnRef.current || !g.inControl) return;
      const now = performance.now();
      text = text.slice(0, 200);
      const n = g.narrator;
      if (freshFlag) n.queue.length = 0;
      for (const [t, at] of n.said) if (now - at >= SAY_AGAIN) n.said.delete(t);
      if (n.said.has(text) && !freshFlag) return;
      n.said.set(text, now);
      n.queue.push(text);
      if (n.queue.length > 2) n.queue.shift();
      speakNext();
    },
    [speakNext]
  );

  // Helpers
  const fresh = (p, now) => p && now - p.at < (p === gRef.current.beacon ? 30000 : 15000);
  const gpsTo = (spot, now) => {
    const g = gRef.current;
    if (!fresh(g.wearer, now) || !spot) return null;
    return { heading: wrap180(bearingDeg(g.wearer, spot) - DECLINATION), distance: distanceM(g.wearer, spot) };
  };
  const waymoHeading = (now) => {
    const g = gRef.current;
    if (g.waymoSeen && now - g.waymoSeen.at < 5000) return g.waymoSeen.heading;
    if (g.cam?.by === "object" && now - g.cam.at < 2000) return g.cam.heading;
    return null;
  };
  const waymoSeeking = (now) => {
    const g = gRef.current;
    if (g.mode?.kind !== "waymo") return false;
    const gr = fresh(g.beacon, now) ? gpsTo(g.beacon, now) : null;
    if (!gr) return true;
    if (gr.distance <= WAYMO_NEAR) g.mode.near = true;
    else if (gr.distance > WAYMO_FAR) g.mode.near = false;
    return !!g.mode.near;
  };
  const waymoAt = (box) => box && gRef.current.waymoBoxes.some((w) => iou(w.box, box) > 0.3);
  const vehicleName = (o) => {
    if (!VEHICLES.includes(o.label)) return o.label;
    if (waymoAt(o.box ?? (o.x1 !== undefined ? [o.x1, o.y1, o.x2, o.y2] : null))) return "Waymo";
    const kind = o.label === "truck" ? "car" : o.label;
    return o.color ? `${o.color} ${kind}` : kind;
  };
  const isTarget = (o) => {
    const g = gRef.current;
    if (g.heading === null) return false;
    const lined = (h) => h != null && Math.abs(wrap180(g.heading + o.angle - h)) < 15;
    if (g.mode?.kind === "waymo") return VEHICLES.includes(o.label) && lined(waymoHeading(performance.now()) ?? g.cam?.heading);
    if (g.mode?.kind === "find") return o.label === g.mode.coco && lined(g.cam?.heading);
    return false;
  };
  const isInTheWay = (o) => {
    const g = gRef.current;
    if (o.distance == null || Math.abs(o.angle) > 20 || o.distance > AVOID_AT || isTarget(o)) return false;
    return !((g.mode?.kind === "find" || g.mode?.kind === "waymo") && g.cam?.distance != null && o.distance >= g.cam.distance - 0.3);
  };
  const isObstacle = (o) => {
    const g = gRef.current;
    if (o.distance == null || Math.abs(o.angle) > 20 || o.distance > stopDistRef.current) return false;
    if (isTarget(o)) return false;
    if ((g.mode?.kind === "find" || g.mode?.kind === "waymo") && g.cam?.distance != null && o.distance >= g.cam.distance - 0.3) return false;
    return true;
  };
  const videoLive = (now) => now - gRef.current.rtc.frameAt < 1000;

  const modeText = () => {
    const m = gRef.current.mode;
    return !m
      ? "none"
      : m.kind === "waymo"
      ? "going to the Waymo"
      : m.kind === "place"
      ? `going to the place "${m.name}"`
      : m.kind === "find"
      ? `finding "${m.prompt === null ? m.asked : m.what}"`
      : "an indoor steering test";
  };
  const modeSentence = (m) => {
    if (m.kind === "waymo") return "Going to the Waymo.";
    if (m.kind === "place") return `Going to ${m.name}.`;
    return `Going to the ${m.what}.`;
  };

  const resetGuidance = useCallback(() => {
    const g = gRef.current;
    g.cam = null;
    g.waymoSeen = null;
    g.lastCar = null;
    g.route = null;
    g.routeAsk.at = -Infinity;
    g.scan = g.shownScan = null;
    Object.assign(g.seek, { waiting: null, presence: [], everSeen: false, raw: null, streak: 0, region: null, distance: null, lostAt: null, box: null, info: "idle" });
    Object.assign(g.arriveAsk, { waiting: null, stepUntil: 0, yes: false, calls: 0, off: "", info: "—" });
    g.aiAsk.meant = null;
    g.onTarget = false;
    g.arrived = false;
    g.connectedBuzzed = false;
    g.nextPulse = 0;
    g.distanceShown = "—";
    g.distanceBy = "";
    g.blockedRuns = 0;
    g.detour = null;
    Object.assign(g.reach, { view: null, touched: false });
    Object.assign(g.finder, { waiting: null, retryAt: 0, info: "idle" });
  }, []);

  const dropCommand = useCallback(() => {
    const ca = gRef.current.commandAsk;
    const w = ca.waiting;
    if (!w) return;
    clearTimeout(w.timer);
    ca.waiting = null;
    w.heard.result = "dropped: something else was chosen";
  }, []);

  const stopGuidance = useCallback(() => {
    gRef.current.mode = null;
    resetGuidance();
    dropCommand();
    clearPresses();
    silenceWrists();
    hush();
  }, [clearPresses, dropCommand, hush, resetGuidance, silenceWrists]);

  const onControl = useCallback(
    (yours) => {
      const was = gRef.current.inControl;
      gRef.current.inControl = yours;
      if (was && !yours) stopGuidance();
    },
    [stopGuidance]
  );

  const takeControl = useCallback(() => {
    if (!gRef.current.inControl) sendWs({ type: "take-control", to: "server" });
    onControl(true);
  }, [onControl, sendWs]);

  const playEcho = useCallback(
    (n) => {
      playPattern("echo", n);
      gRef.current.nextPulse = gRef.current.echoUntil = performance.now();
    },
    [playPattern]
  );

  const startMode = useCallback(
    (m, echo) => {
      takeControl();
      resetGuidance();
      dropCommand();
      const g = gRef.current;
      g.mode = m;
      g.rideStage = m.kind === "waymo" ? "requested" : "";
      Object.assign(g.task, { at: m.kind === "test" ? 0 : performance.now(), done: 0 });
      playEcho(echo);
      if (m.kind !== "test" && m.prompt !== null) narrate(modeSentence(m), true);
    },
    [dropCommand, narrate, playEcho, resetGuidance, takeControl]
  );

  const choose = useCallback(
    (n) => {
      const c = CHOICES[n - 1];
      if (!c) {
        playPattern("search", "not a choice");
        return;
      }
      startMode(
        n === 1 ? { kind: "waymo", name: "Waymo", what: "Waymo", coco: "car" } : { kind: "place", name: c.name, place: c },
        n
      );
    },
    [playPattern, startMode]
  );
  chooseRef.current = choose;

  const findThing = useCallback(
    (text, askAi = true) => {
      const what = cleanThing(cleanThing(text).replace(VERB, ""));
      if (!what) return false;
      const g = gRef.current;
      const ws = wsRefHolder.current?.current;
      if (VAGUE.test(what) && askAi && aiOnRef.current && ws?.readyState === 1) {
        const id = ++g.aiAsk.nextId;
        startMode({ kind: "find", ...thingFields(what), prompt: null, asked: what, askId: id }, 1);
        g.aiAsk.info = `asking what "${what}" means…`;
        ws.send(JSON.stringify({ type: "ask-what", to: "server", id, request: what }));
        return true;
      }
      startMode({ kind: "find", ...thingFields(what) }, 1);
      return true;
    },
    [startMode]
  );

  const settleWhat = useCallback(
    (thing, reason, tokens, ms) => {
      const g = gRef.current;
      const what = cleanThing(thing || "") || g.mode.asked;
      Object.assign(g.mode, thingFields(what));
      g.aiAsk.meant = {
        asked: g.mode.asked,
        what,
        reason: thing ? reason : `no answer (${reason}), so looking for the words as said`,
      };
      g.aiAsk.info = thing
        ? `"${g.mode.asked}" → "${what}" · ${(ms / 1000).toFixed(1)} s · ${tokens} tokens`
        : `"${g.mode.asked}": ${reason}`;
      narrate(modeSentence(g.mode), true);
    },
    [narrate]
  );

  const applyCommand = useCallback(
    (c, said) => {
      const g = gRef.current;
      if (c.intent === "waymo") {
        choose(1);
        return "Waymo";
      }
      if (c.intent === "place") {
        const i = CHOICES.findIndex((ch, idx) => idx > 0 && cleanThing(ch.name) === cleanThing(String(c.place || "")));
        if (i < 1) return null;
        choose(i + 1);
        return CHOICES[i].name;
      }
      if (c.intent === "find") {
        const what = cleanThing(String(c.thing || ""));
        if (!what) return null;
        startMode({ kind: "find", ...thingFields(what) }, 1);
        if (said) g.aiAsk.meant = { asked: said, what, reason: c.reason || "" };
        return g.mode.name;
      }
      if (c.intent === "stop") {
        stopGuidance();
        playPattern("stopped");
        return "stop";
      }
      if (c.intent === "repeat") {
        if (!g.mode) {
          playPattern("search", "nothing to repeat");
          return "repeat: nothing chosen";
        }
        playEcho(g.mode.kind === "place" ? CHOICES.indexOf(g.mode.place) + 1 : 1);
        return `repeat: ${g.mode.name}`;
      }
      if (c.intent === "none") {
        playPattern("search", "didn't understand");
        return "didn't understand";
      }
      return null;
    },
    [choose, playEcho, playPattern, startMode, stopGuidance]
  );

  const localCommand = useCallback(
    (text) => {
      const t = plain(words(text));
      if (STOP.test(t)) return applyCommand({ intent: "stop" });
      if (REPEAT.test(t)) return applyCommand({ intent: "repeat" });
      const asked = VERB.test(t);
      const thing = cleanThing(t.replace(VERB, ""));
      if (/^(?:way ?mo|way more)$/.test(thing)) return applyCommand({ intent: "waymo" });
      const place = PLACES.find((p) => thing === cleanThing(p.name));
      if (place) return applyCommand({ intent: "place", place: place.name });
      if (asked && thing && !NOT_A_THING.test(thing) && findThing(thing, false)) return gRef.current.mode.name;
      return applyCommand({ intent: "none" });
    },
    [applyCommand, findThing]
  );

  const fallBack = useCallback(
    (w, why) => {
      gRef.current.commandAsk.info = `"${w.text}": ${why}, so the built-in grammar`;
      w.heard.result = localCommand(w.text);
    },
    [localCommand]
  );

  const runCommand = useCallback(
    (text, h) => {
      dropCommand();
      const g = gRef.current;
      const ca = g.commandAsk;
      if (STOP.test(plain(text))) {
        ca.info = `"${text}" → stop (at once, no Gemini)`;
        h.result = applyCommand({ intent: "stop" });
        return;
      }
      const ws = wsRefHolder.current?.current;
      if (!aiOnRef.current || ws?.readyState !== 1) {
        ca.info = `"${text}": ${aiOnRef.current ? "no link to the server" : "Gemini off"}, so the built-in grammar`;
        h.result = localCommand(text);
        return;
      }
      const id = ++ca.nextId;
      const w = (ca.waiting = { id, text, heard: h });
      w.timer = setTimeout(() => {
        if (ca.waiting !== w) return;
        ca.waiting = null;
        fallBack(w, `no answer in ${COMMAND_WAIT / 1000} s`);
      }, COMMAND_WAIT);
      ca.info = `asking what "${text}" means…`;
      h.result = "understanding…";
      ws.send(
        JSON.stringify({
          type: "ask-command",
          to: "server",
          id,
          text,
          places: PLACES.map((p) => p.name),
          current: modeText(),
        })
      );
      playPattern("listening", "heard you: working on it");
    },
    [applyCommand, dropCommand, fallBack, localCommand, playPattern]
  );

  const onHeard = useCallback(
    (text) => {
      const now = performance.now();
      const g = gRef.current;
      text = String(text ?? "");
      if (!words(text)) return;
      let command = wakeWord(text);
      if (command === null && now < g.armedUntil) command = words(text);
      if (command === null) {
        const after = afterLastWake(text);
        if (after && STOP.test(after)) command = after;
      }
      if (command === null) {
        if (!(g.heard && g.heard.result !== IGNORED && now - g.heard.at < 5000)) {
          g.heard = { text, result: IGNORED, at: now };
        }
        return;
      }
      g.heard = { text, said: unwake(text), result: "", at: now };
      if (!command) {
        g.armedUntil = now + ARMED_FOR;
        g.heard.result = "listening…";
        playPattern("listening");
        return;
      }
      g.armedUntil = 0;
      runCommand(command, g.heard);
    },
    [playPattern, runCommand]
  );

  const drawFeed = useCallback((img, W, H) => {
    const feed = feedCanvasRef.current;
    if (!feed) return;
    const fctx = feed.getContext("2d");
    const g = gRef.current;
    const shown = feed.getBoundingClientRect();
    const fit = Math.min(shown.width / W, shown.height / H) || 1;
    const k = Math.min(4, Math.max(1, fit * (window.devicePixelRatio || 1)));
    if (feed.width !== Math.round(W * k) || feed.height !== Math.round(H * k)) {
      feed.width = Math.round(W * k);
      feed.height = Math.round(H * k);
    }
    fctx.setTransform(k, 0, 0, k, 0, 0);
    if (img) fctx.drawImage(img, 0, 0, W, H);
    else fctx.clearRect(0, 0, W, H);
    const px = 1 / fit;
    const rr = (x, y, w, h, r) => (fctx.roundRect ? fctx.roundRect(x, y, w, h, r) : fctx.rect(x, y, w, h));
    const tag = (text, x, y, color) => {
      fctx.font = `600 ${11 * px}px "Google Sans Flex", "Google Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
      const w = fctx.measureText(text).width + 12 * px;
      const h = 20 * px;
      const ty = y - h - 3 * px >= 0 ? y - h - 3 * px : y + 3 * px;
      fctx.fillStyle = color;
      fctx.beginPath();
      rr(x, ty, w, h, 10 * px);
      fctx.fill();
      fctx.fillStyle = color === RED ? "#fff" : "#04121a";
      fctx.fillText(text, x + 6 * px, ty + 14 * px);
    };
    fctx.lineJoin = "round";
    for (const b of performance.now() - g.feedBoxesAt < 1500 ? g.feedBoxes : []) {
      const color = b.obstacle ? RED : b.avoid ? YELLOW : b.target ? GREEN : WHITE;
      const x = b.x1 * W;
      const y = b.y1 * H;
      fctx.strokeStyle = color;
      fctx.lineWidth = 2.5 * px;
      fctx.beginPath();
      rr(x, y, (b.x2 - b.x1) * W, (b.y2 - b.y1) * H, 6 * px);
      fctx.stroke();
      tag(
        b.obstacle ? "STOP" : b.avoid ? "AVOID" : b.target ? (g.mode?.kind === "find" ? g.mode.what : "Waymo") : capital(vehicleName(b)),
        x,
        y,
        color
      );
    }
    if (g.reach.view && (g.arrived === "handle" || g.arrived === "thing")) {
      const tx = g.reach.view.tx * W;
      const ty = g.reach.view.ty * H;
      const hx = g.reach.view.hx * W;
      const hy = g.reach.view.hy * H;
      fctx.strokeStyle = YELLOW;
      fctx.lineWidth = 2 * px;
      fctx.setLineDash([5 * px, 4 * px]);
      fctx.beginPath();
      fctx.moveTo(hx, hy);
      fctx.lineTo(tx, ty);
      fctx.stroke();
      fctx.setLineDash([]);
      fctx.strokeStyle = GREEN;
      fctx.lineWidth = 3 * px;
      fctx.beginPath();
      fctx.arc(tx, ty, 12 * px, 0, 2 * Math.PI);
      fctx.moveTo(tx - 18 * px, ty);
      fctx.lineTo(tx + 18 * px, ty);
      fctx.moveTo(tx, ty - 18 * px);
      fctx.lineTo(tx, ty + 18 * px);
      fctx.stroke();
      fctx.fillStyle = YELLOW;
      fctx.beginPath();
      fctx.arc(hx, hy, 7 * px, 0, 2 * Math.PI);
      fctx.fill();
    }
    if (g.mode?.kind === "find" && g.seek.box && performance.now() - g.seek.box.at < 1000) {
      const [x1, y1, x2, y2] = g.seek.box.box;
      fctx.strokeStyle = GREEN;
      fctx.lineWidth = 2 * px;
      fctx.setLineDash([6 * px, 4 * px]);
      fctx.beginPath();
      rr(x1 * W, y1 * H, (x2 - x1) * W, (y2 - y1) * H, 6 * px);
      fctx.stroke();
      fctx.setLineDash([]);
    }
  }, []);

  const setFeedBoxes = (boxes) => {
    gRef.current.feedBoxes = boxes.map((b) => ({
      ...b,
      obstacle: isObstacle(b),
      avoid: isInTheWay(b),
      target: isTarget(b),
    }));
    gRef.current.feedBoxesAt = performance.now();
  };

  const grabVideo = (size = 360) => {
    const v = feedVideoRef.current;
    const g = gRef.current;
    if (!v?.videoWidth || !g.lastFrame?.focal) return null;
    if (!g.grabCanvas) g.grabCanvas = document.createElement("canvas");
    const grab = g.grabCanvas;
    const s = size / Math.max(v.videoWidth, v.videoHeight);
    grab.width = Math.round(v.videoWidth * s);
    grab.height = Math.round(v.videoHeight * s);
    grab.getContext("2d").drawImage(v, 0, 0, grab.width, grab.height);
    return {
      image: grab.toDataURL("image/jpeg", 0.7),
      w: grab.width,
      h: grab.height,
      focal: (g.lastFrame.focal * size) / 960,
      at: performance.now(),
    };
  };

  const setObstacle = (label, distance, src, now) => {
    const g = gRef.current;
    if (src === "depth" && g.obstacle?.src === "yolo" && now - g.obstacle.at < 600) return;
    g.obstacle = { label, distance, src, at: now };
  };

  // WebSocket connection
  const { wsRef } = useWebSocket({
    url: wsUrl,
    onMessage: (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      const now = performance.now();
      const g = gRef.current;

      if (msg.type === "beacon") {
        g.beacon = { lat: msg.lat, lon: msg.lon, acc: msg.acc, at: now - (msg.age || 0) };
        return;
      }
      if (msg.type === "found") {
        const req = g.finder.waiting;
        if (req?.id !== msg.id) return;
        g.finder.waiting = null;
        if (req.mode !== g.mode) return;
        if (!msg.boxes) {
          g.finder.retryAt = performance.now() + (msg.reason === "busy" ? 500 : 2000);
          g.finder.info = msg.reason;
          return;
        }
        const b = msg.boxes
          .filter((bx) => bx.x2 - bx.x1 < 0.4 * msg.w && bx.score >= 0.12)
          .sort((a, c) => c.score - a.score)[0];
        const dpx = (px) => (Math.atan(px / msg.focal) * 180) / Math.PI;
        if (b) {
          const fromBox = (msg.focal * HANDLE_WIDTH) / (b.x2 - b.x1);
          const fromCar = g.lastCar && now - g.lastCar.at < 3000 ? g.lastCar.distance : Infinity;
          g.cam = {
            heading: wrap180(req.heading + dpx((b.x1 + b.x2) / 2 - msg.w / 2)),
            distance: Math.min(fromBox, fromCar),
            up: -dpx((b.y1 + b.y2) / 2 - msg.h / 2) - (g.lastFrame?.pitch ?? 0),
            box: [b.x1 / msg.w, b.y1 / msg.h, b.x2 / msg.w, b.y2 / msg.h],
            boxHeading: req.heading,
            at: now,
            by: "handle",
          };
        }
        g.finder.info = `door handle: ${msg.ms} ms · ${b ? `${Math.round(b.score * 100)}%` : "none in view"}`;
        return;
      }
      if (msg.type === "preview") {
        setFeedBoxes(msg.boxes || []);
        g.previewAt = now;
        g.previewCam = msg.cam;
        if (g.feedImg) g.feedImg.src = msg.image;
        return;
      }
      if (msg.type === "rtc") {
        if (msg.page !== g.rtcPage || msg.pc !== g.rtc.id || !g.rtc.pc) return;
        const pc = g.rtc.pc;
        if (msg.sdp?.type === "answer") pc.setRemoteDescription(msg.sdp).then(g.rtc.answered.resolve, () => {});
        else if (msg.candidate) g.rtc.answered.then(() => pc.addIceCandidate(msg.candidate)).catch(() => {});
        return;
      }
      if (msg.type === "depth-skip") {
        g.depthAsk.waiting = false;
        return;
      }
      if (msg.type === "control") {
        onControl(msg.yours);
        return;
      }
      if (msg.type === "hello") {
        if (g.serverBuild && g.serverBuild !== msg.build) window.location.reload();
        g.serverBuild = msg.build;
        return;
      }
      if (msg.type === "heard") {
        if (g.inControl) onHeard(msg.text);
        return;
      }
      if (msg.type === "waymo") {
        const cars = msg.cars;
        if (!cars?.length) return;
        g.waymoBest = { prob: Math.max(...cars.map((c) => c.prob)), at: now };
        for (const c of cars) {
          if (!c.box) continue;
          if (c.prob >= WAYMO_SURE) {
            const same = g.waymoBoxes.find((w) => iou(w.box, c.box) > 0.3);
            if (same) Object.assign(same, { box: c.box, prob: c.prob, seen: now });
            else g.waymoBoxes.push({ box: c.box, prob: c.prob, seen: now });
          } else if (c.prob < 0.5) {
            g.waymoBoxes = g.waymoBoxes.filter((w) => iou(w.box, c.box) <= 0.5);
          }
        }
        if (typeof msg.compass !== "number") return;
        const sure = cars
          .filter((c) => c.prob >= WAYMO_SURE || anyCarRef.current)
          .map((c) => ({ ...c, heading: wrap180(msg.compass + c.angle) }));
        if (!sure.length || g.mode?.kind !== "waymo") return;
        const gr = fresh(g.beacon, now) ? gpsTo(g.beacon, now) : null;
        const best = gr
          ? sure.reduce((a, b) => (Math.abs(wrap180(b.heading - gr.heading)) < Math.abs(wrap180(a.heading - gr.heading)) ? b : a))
          : sure.reduce((a, b) => (b.prob > a.prob ? b : a));
        g.waymoSeen = { heading: best.heading, distance: best.distance, prob: best.prob, at: now };
        return;
      }
      if (msg.type === "depth") {
        g.depthAsk.waiting = false;
        g.depthSeen = {
          at: now,
          ms: msg.ms,
          text: !msg.ok
            ? msg.why
            : msg.found.length
            ? msg.found.map((z) => `${z.kind} ${z.distance} m ${z.angle >= 0 ? "+" : ""}${z.angle}°`).join(", ")
            : `clear (floor ${Math.round(msg.floor * 100)}%)`,
        };
        if (!depthOnRef.current || !g.mode || g.arrived === "handle" || g.arrived === "thing") return;
        const target = (g.mode.kind === "find" || g.mode.kind === "waymo") && g.cam?.distance != null ? g.cam.distance : null;
        if (!msg.ok) {
          g.blockedRuns = /floor not visible/.test(msg.why) ? g.blockedRuns + 1 : 0;
          if (g.blockedRuns >= 2 && !(target != null && target < 2.5)) {
            setObstacle("something close (no floor in view)", null, "depth", now);
          }
          return;
        }
        g.blockedRuns = 0;
        g.depthAround = { at: now, around: msg.around || null };
        const z = msg.found
          .filter((item) => item.distance <= stopDistRef.current && Math.abs(item.angle) <= 20 && !(target != null && item.distance >= target - 0.3))
          .sort((a, b) => a.distance - b.distance)[0];
        if (z) setObstacle(z.kind === "drop" ? "drop-off" : "something", z.distance, "depth", now);
        return;
      }
      if (msg.type === "detected") {
        const req = g.seek.waiting;
        if (req?.id !== msg.id) return;
        g.seek.waiting = null;
        if (req.mode !== g.mode || (g.mode?.kind !== "find" && !waymoSeeking(now))) return;
        if (!msg.boxes) {
          g.seek.info = msg.reason;
          return;
        }
        let found = msg.boxes.filter(
          (b) => (g.mode.kind === "waymo" ? VEHICLES.includes(b.label) : b.label === g.mode.coco) && b.score >= SEEK.CONF
        );
        const gr = g.mode.kind === "waymo" && fresh(g.beacon, now) ? gpsTo(g.beacon, now) : null;
        const fz = (req.focal960 * Math.max(msg.w, msg.h)) / 960;
        const off = (b) => Math.abs(wrap180(req.heading + deg((b.x1 + b.x2) / 2 - msg.w / 2, fz) - gr.heading));
        const carM = (b) => (fz * 1.5) / Math.max(b.y2 - b.y1, 1);
        if (gr) {
          found = found
            .filter((b) => off(b) < 40 && Math.abs(carM(b) - gr.distance) <= 6 + 0.4 * gr.distance)
            .sort((a, b) => off(a) - off(b))
            .slice(0, 1);
        }
        g.seek.presence.push(found.length > 0);
        if (g.seek.presence.length > SEEK.WINDOW) g.seek.presence.shift();
        const hits = g.seek.presence.filter(Boolean).length;
        g.seek.info = `${msg.ms} ms · ${found.length ? `${found.length} ${g.mode.coco}` : `no ${g.mode.coco}`} in view · in ${hits} of the last ${g.seek.presence.length} frames`;
        if (hits >= SEEK.MIN_HITS && found.length) {
          const b = found.reduce((a, c) =>
            Math.abs((c.x1 + c.x2) / 2 - msg.w / 2) < Math.abs((a.x1 + a.x2) / 2 - msg.w / 2) ? c : a
          );
          const box = [b.x1 / msg.w, b.y1 / msg.h, b.x2 / msg.w, b.y2 / msg.h];
          const at = locate(box, g.mode.coco);
          const key = `${at.region} ${at.distance}`;
          g.seek.streak = key === g.seek.raw ? g.seek.streak + 1 : 1;
          g.seek.raw = key;
          if (g.seek.streak >= SEEK.STREAK || !g.seek.region) {
            Object.assign(g.seek, { region: at.region, distance: at.distance });
          }
          const first = !g.seek.everSeen;
          Object.assign(g.seek, { everSeen: true, lostAt: null, box: { box, at: now } });
          const f = (req.focal960 * Math.max(msg.w, msg.h)) / 960;
          const cx = ((box[0] + box[2]) / 2 - 0.5) * msg.w;
          const cy = ((box[1] + box[3]) / 2 - 0.5) * msg.h;
          g.cam = {
            heading: wrap180(req.heading + deg(cx, f)),
            distance:
              g.mode.kind === "waymo"
                ? (f * 1.5) / Math.max((box[3] - box[1]) * msg.h, 1)
                : (f * (SIZE_M[g.mode.coco] ?? DEFAULT_SIZE_M)) / Math.max((box[2] - box[0]) * msg.w, (box[3] - box[1]) * msg.h, 1),
            up: -deg(cy, f) - req.pitch,
            box,
            boxHeading: req.heading,
            region: g.seek.region,
            bucket: g.seek.distance,
            at: now,
            by: "thing",
            score: b.score,
          };
          g.seek.info += ` · ${g.seek.region}, ${g.seek.distance}`;
          if (first) narrate(`Found the ${g.mode.what}, ${REGION_WORDS[g.seek.region]}.`, true);
        } else if (g.seek.everSeen && hits === 0 && g.seek.lostAt === null) {
          g.seek.lostAt = now;
          narrate(`Lost sight of the ${g.mode.what}. It was ${REGION_WORDS[g.seek.region]}.`);
        }
        return;
      }
      if (msg.type === "ai-arrived") {
        const req = g.arriveAsk.waiting;
        if (req?.id !== msg.id) return;
        g.arriveAsk.waiting = null;
        if (req.mode !== g.mode) return;
        if (typeof msg.arrived !== "boolean") {
          g.arriveAsk.off = msg.reason || "no answer";
          g.arriveAsk.info = g.arriveAsk.off;
          return;
        }
        g.arriveAsk.info = `${msg.arrived ? "yes" : "not yet"}${msg.distance_m != null ? `, about ${msg.distance_m} m` : ""} · ${(msg.ms / 1000).toFixed(1)} s · ${msg.reason || ""}`;
        if (msg.arrived) g.arriveAsk.yes = true;
        else g.arriveAsk.stepUntil = performance.now() + ARRIVE.STEP;
        return;
      }
      if (msg.type === "ai-what") {
        if (g.mode?.kind === "find" && g.mode.askId === msg.id && g.mode.prompt === null) {
          settleWhat(msg.thing, msg.reason, msg.tokens, msg.ms);
        }
        return;
      }
      if (msg.type === "ai-command") {
        const w = g.commandAsk.waiting;
        if (w?.id !== msg.id) return;
        clearTimeout(w.timer);
        g.commandAsk.waiting = null;
        const result = msg.command ? applyCommand(msg.command, w.heard.said) : null;
        if (!result) {
          return fallBack(
            w,
            msg.command ? `can't use "${msg.command.intent}${msg.command.place ? ` ${msg.command.place}` : ""}"` : msg.reason || "no answer"
          );
        }
        g.commandAsk.info = `"${w.text}" → ${result} · ${((msg.ms || 0) / 1000).toFixed(1)} s · ${msg.tokens ?? "?"} tokens`;
        w.heard.result = result;
        return;
      }
      if (msg.type === "speech") {
        const job = g.narrator.job;
        if (job?.id !== msg.id || job.started) return;
        clearTimeout(job.timer);
        if (typeof msg.audio !== "string" || !msg.audio.startsWith("data:audio/")) {
          return browserVoice(job, msg.reason || "no audio");
        }
        job.started = true;
        g.narrator.info = `"${job.text}" · ElevenLabs${msg.cached ? " (cached)" : ""}`;
        const a = (job.audio = new Audio(msg.audio));
        a.onended = a.onerror = job.done;
        a.play().catch(job.done);
        job.timer = setTimeout(job.done, 20000);
        return;
      }
      if (msg.type !== "eyes") return;

      g.lastEyes = now;
      if (typeof msg.compass === "number") {
        g.heading = wrap180(msg.compass);
        g.headingAt = now;
      }
      if (msg.frame) g.lastFrame = msg.frame;
      if (msg.hands) g.handsSeen = { list: msg.hands, at: now };
      if (msg.gps) g.wearer = { lat: msg.gps.lat, lon: msg.gps.lon, acc: msg.gps.acc, at: now - (msg.gps.age || 0) };
      if (msg.objects) {
        setFeedBoxes(msg.objects.filter((o) => o.box).map((o) => ({ ...o, x1: o.box[0], y1: o.box[1], x2: o.box[2], y2: o.box[3] })));
        g.waymoBoxes = g.waymoBoxes.filter((w) => now - w.seen < 3000);
        for (const w of g.waymoBoxes) {
          let best = null;
          let bestIou = 0.3;
          for (const o of msg.objects) {
            if (VEHICLES.includes(o.label) && o.box && iou(w.box, o.box) > bestIou) {
              best = o;
              bestIou = iou(w.box, o.box);
            }
          }
          if (best) {
            w.box = best.box;
            w.seen = now;
          }
        }
      }
      if (!msg.objects || g.heading === null) return;
      g.latestObjects = msg.objects;
      g.latestObjectsAt = now;

      let car = null;
      if (g.mode?.kind === "waymo" && !waymoSeeking(now)) {
        const list = msg.objects.filter((o) => VEHICLES.includes(o.label));
        const aim = waymoHeading(now);
        if (aim === null) {
          const gr = fresh(g.beacon, now) ? gpsTo(g.beacon, now) : null;
          if (gr && gr.distance <= BEACON_CAR_RANGE) {
            const off = (o) => Math.abs(wrap180(g.heading + o.angle - gr.heading));
            const near = list.filter((o) => off(o) < 25 && (o.distance == null || Math.abs(o.distance - gr.distance) < 8));
            car = near.length ? near.reduce((a, b) => (off(b) < off(a) ? b : a)) : null;
          }
        } else {
          const off = (o) => Math.abs(wrap180(g.heading + o.angle - aim));
          const filtered = list.filter((o) => off(o) < 12);
          car = filtered.length ? filtered.reduce((a, b) => (off(b) < off(a) ? b : a)) : null;
        }
        if (car?.distance != null) g.lastCar = { distance: car.distance, at: now };
        if (car && !(g.cam?.by === "handle" && (now - g.cam.at < 4000 || g.arrived === "handle"))) {
          g.cam = { heading: wrap180(g.heading + car.angle), distance: car.distance, at: now, by: "object" };
        }
      }
      const obs = msg.objects.filter((o) => o !== car && isObstacle(o)).sort((a, b) => a.distance - b.distance)[0];
      if (obs) setObstacle(obs.label, obs.distance, "yolo", now);
    },
  });
  wsRefHolder.current = wsRef;

  useEffect(() => {
    document.title = "Paradise";
  }, []);

  // BroadcastChannel for /legend
  useEffect(() => {
    const link = "BroadcastChannel" in window ? new BroadcastChannel("paradise-legend") : null;
    if (!link) return;
    link.onmessage = ({ data }) => {
      const g = gRef.current;
      if (data?.type === "hello") {
        link.postMessage({ type: "here", idle: !g.mode, joyL: !!joyLRef.current, joyR: !!joyRRef.current });
      }
      if (data?.type !== "play" || g.mode) return;
      const args = (Array.isArray(data.args) ? data.args : []).filter(Number.isFinite).slice(0, 1).map((a) => clamp(a, 0, 9));
      playPattern(data.pattern, ...args);
    };
    return () => link.close();
  }, [joyLRef, joyRRef, playPattern]);

  // Feed image loader
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      if (videoLive(performance.now())) return;
      drawFeed(img, img.width, img.height);
    };
    gRef.current.feedImg = img;
  }, [drawFeed]);

  // Main guidance loop (50 ms) + periodic background intervals
  useEffect(() => {
    const reachedThing = (now, say) => {
      const g = gRef.current;
      g.arrived = "thing";
      g.mode.found = true;
      playPattern("arrived");
      narrate(`You're at the ${g.mode.what}.`, true);
      return say(`ARRIVED: the ${g.mode.what} is within reach`);
    };

    const arriveTick = (now, say, distance) => {
      const g = gRef.current;
      if (g.arriveAsk.yes) return reachedThing(now, say);
      const car = g.mode.kind === "waymo";
      const askM = car ? 1.8 : ARRIVE.ASK_M;
      const localM = car ? 1.4 : ARRIVE.LOCAL_M;
      const offBottom = g.cam.box[3] > 0.97 && now - g.cam.at > 400 && distance != null && distance <= (car ? 3 : ARRIVE.OFF_BOTTOM_M);
      const close = (distance != null && distance <= askM) || offBottom;
      if (now < g.arriveAsk.stepUntil) {
        if (Math.abs(wrap180(g.cam.heading - g.heading)) > marginRef.current + 5) return;
        if (now >= g.nextPulse) {
          g.nextPulse = now + 100;
          playPattern("approach");
        }
        return say(`APPROACHING: a step closer (the AI: ${g.arriveAsk.info})`);
      }
      if (!close) return;
      if (g.arriveAsk.waiting) {
        if (now - g.arriveAsk.waiting.at < ARRIVE.WAIT) return say(`CHECKING: stand still, is the ${g.mode.what} within reach?`);
        g.arriveAsk.waiting = null;
        g.arriveAsk.off = "no answer in time";
      }
      const ws = wsRefHolder.current?.current;
      const image =
        g.arriveAsk.off || !aiOnRef.current || g.arriveAsk.calls >= ARRIVE.MAX || ws?.readyState !== 1
          ? null
          : videoLive(now)
          ? grabVideo(640)?.image
          : now - g.previewAt < 1000
          ? g.feedImg?.src
          : null;
      if (!image) {
        g.arriveAsk.info = `by the camera: ${distance != null ? `${distance.toFixed(2)} m` : "?"}${g.arriveAsk.off ? ` (AI: ${g.arriveAsk.off})` : ""}`;
        const filling = car && g.cam.box[3] - g.cam.box[1] > 0.85;
        return (distance != null && distance <= localM) || filling ? reachedThing(now, say) : undefined;
      }
      g.arriveAsk.calls++;
      g.arriveAsk.waiting = { id: ++g.arriveAsk.nextId, at: now, mode: g.mode };
      g.arriveAsk.info = `asking (${g.arriveAsk.calls} of ${ARRIVE.MAX})…`;
      ws.send(
        JSON.stringify({
          type: "ask-arrived",
          to: "server",
          id: g.arriveAsk.nextId,
          what: g.mode.what,
          image,
          inView: now - g.cam.at < 600,
        })
      );
      return say(`CHECKING: stand still, is the ${g.mode.what} within reach?`);
    };

    const newScan = (now) => {
      gRef.current.scan = gRef.current.shownScan = { start: gRef.current.heading, i: 0, phase: "turn", at: now };
    };
    const giveUp = (why, say) => {
      const g = gRef.current;
      Object.assign(g.scan, { phase: "done", why });
      playPattern("search", "not found");
      narrate(`I couldn't find the ${g.mode.what}.`, true);
      return say(`NOT FOUND: ${why}`);
    };
    const scanTick = (now, say) => {
      const g = gRef.current;
      const s = g.scan;
      if (s.phase === "done") return say(`NOT FOUND: ${s.why}`);
      if (g.mode.kind === "find" && !g.seek.everSeen && now - g.task.at > SEEK.TIMEOUT) {
        return giveUp(`no ${g.mode.what} anywhere around you in ${SEEK.TIMEOUT / 1000} s`, say);
      }
      const n = `${(s.i % SCAN_STOPS) + 1} of ${SCAN_STOPS}`;
      const err = wrap180(s.start + (s.i * 360) / SCAN_STOPS - g.heading);
      if (s.phase === "turn") {
        if (Math.abs(err) > SCAN_LINED) {
          if (now >= g.nextPulse) {
            g.nextPulse = now + 100;
            playPattern(err < 0 ? "left" : "right");
          }
          return say(`SCANNING: turn ${err < 0 ? "left" : "right"} ${Math.abs(err).toFixed(0)}° (stop ${n})`);
        }
        Object.assign(s, { phase: "look", at: now });
      }
      if (now - s.at < LOOK) return say(`SCANNING: hold still, looking (stop ${n})`);
      Object.assign(s, { phase: "turn", i: s.i + 1 });
      return say(`SCANNING: next stop (${(s.i % SCAN_STOPS) + 1} of ${SCAN_STOPS})`);
    };

    const askRoute = async (from, to) => {
      const g = gRef.current;
      Object.assign(g.routeAsk, { at: performance.now(), busy: true, info: "asking OpenStreetMap…" });
      try {
        const r = await fetch(`${ROUTER}${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`);
        const j = await r.json();
        if (j.code !== "Ok" || !j.routes?.length) throw new Error(j.message || j.code || `HTTP ${r.status}`);
        const pts = [
          { lat: from.lat, lon: from.lon },
          ...j.routes[0].geometry.coordinates.map(([lon, lat]) => ({ lat, lon })),
          { lat: to.lat, lon: to.lon },
        ];
        g.route = { to: { lat: to.lat, lon: to.lon }, pts, seg: 0 };
        g.routeAsk.info = `${Math.round(j.routes[0].distance)} m walk, ${pts.length} points`;
      } catch (err) {
        g.route = null;
        g.routeAsk.info = `no route (${err.message}): straight line`;
      }
      g.routeAsk.busy = false;
    };

    const routeAim = (r, me) => {
      const kx = 111320 * Math.cos(rad(me.lat));
      const ky = 110540;
      const P = r.pts.map((p) => [(p.lon - me.lon) * kx, (p.lat - me.lat) * ky]);
      let best = { d: Infinity, i: r.seg, t: 0 };
      for (let i = r.seg, along = 0; i < P.length - 1 && along < 80; i++) {
        const [ax, ay] = P[i];
        const dx = P[i + 1][0] - ax;
        const dy = P[i + 1][1] - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best.d) best = { d, i, t };
        if (i > r.seg) along += Math.sqrt(len2);
      }
      r.seg = best.i;
      const dir = (a, b) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
      const isCorner = (j) =>
        j < P.length - 1 &&
        Math.hypot(P[j][0] - P[j - 1][0], P[j][1] - P[j - 1][1]) > 0.5 &&
        Math.hypot(P[j + 1][0] - P[j][0], P[j + 1][1] - P[j][1]) > 0.5 &&
        Math.abs(wrap180(dir(P[j], P[j + 1]) - dir(P[j - 1], P[j]))) > ROUTE_CORNER;
      const { i, t } = best;
      let x = P[i][0] + t * (P[i + 1][0] - P[i][0]);
      let y = P[i][1] + t * (P[i + 1][1] - P[i][1]);
      let budget = ROUTE_AHEAD;
      let aim = null;
      let left = best.d;
      for (let j = i + 1; j < P.length; j++) {
        const len = Math.hypot(P[j][0] - x, P[j][1] - y);
        if (!aim && len >= budget) aim = [x + ((P[j][0] - x) * budget) / len, y + ((P[j][1] - y) * budget) / len];
        else if (!aim) {
          budget -= len;
          if (isCorner(j) && Math.hypot(P[j][0], P[j][1]) > ROUTE_NEAR) aim = P[j];
        }
        left += len;
        [x, y] = P[j];
      }
      aim ??= P[P.length - 1];
      return { x: aim[0], y: aim[1], off: best.d, left };
    };

    const routeTo = (spot, now) => {
      const g = gRef.current;
      if (!routeOnRef.current || !fresh(g.wearer, now) || !spot) return null;
      const stale = !g.route || distanceM(g.route.to, spot) > 20;
      if (!stale) g.route.pts[g.route.pts.length - 1] = { lat: spot.lat, lon: spot.lon };
      const aim = stale ? null : routeAim(g.route, g.wearer);
      const off = aim && aim.off > Math.max(ROUTE_OFF, g.wearer.acc);
      if ((stale || off) && !g.routeAsk.busy && now - g.routeAsk.at > ROUTE_EVERY) askRoute(g.wearer, spot);
      if (!aim) return null;
      g.route.off = aim.off;
      return { heading: wrap180((Math.atan2(aim.x, aim.y) * 180) / Math.PI - DECLINATION), distance: aim.left, route: true };
    };

    const placeSpot = (now) => {
      const g = gRef.current;
      const p = g.mode.place;
      if (p.lat !== undefined) return p;
      if (!g.mode.spot && fresh(g.wearer, now)) {
        g.mode.spot = {
          lat: g.wearer.lat + (p.north || 0) / 111320,
          lon: g.wearer.lon + (p.east || 0) / (111320 * Math.cos(rad(g.wearer.lat))),
        };
      }
      return g.mode.spot;
    };

    const blocker = (now, targetDistance) => {
      const g = gRef.current;
      const behindTarget = (d) => targetDistance != null && d >= targetDistance - 0.3;
      let best = null;
      const dz = depthOnRef.current && g.depthAround && now - g.depthAround.at < 800 ? g.depthAround.around : null;
      if (dz && dz.distance <= AVOID_AT && !behindTarget(dz.distance)) {
        best = { distance: dz.distance, left: dz.left, right: dz.right, label: "something" };
      }
      if (g.lastFrame && now - g.latestObjectsAt < 1200) {
        for (const o of g.latestObjects) {
          if (o.distance == null || !o.box || o.distance > AVOID_AT || behindTarget(o.distance) || isTarget(o)) continue;
          const pad = (Math.atan(SHOULDERS / o.distance) * 180) / Math.PI;
          const l = deg((o.box[0] - 0.5) * g.lastFrame.w, g.lastFrame.focal) - pad;
          const r = deg((o.box[2] - 0.5) * g.lastFrame.w, g.lastFrame.focal) + pad;
          if (l > 0 || r < 0) continue;
          if (!best || o.distance < best.distance) {
            best = {
              distance: o.distance,
              left: o.box[0] > 0.02 ? Math.round(l) : null,
              right: o.box[2] < 0.98 ? Math.round(r) : null,
              label: vehicleName(o),
            };
          }
        }
      }
      return best;
    };

    const showStatus = (guide, obs) => {
      const now = performance.now();
      const g = gRef.current;
      const reaching = g.arrived === "handle" || g.arrived === "thing";
      const m = guide.match(/^([A-Z]+(?: [A-Z]+)*)\b:?\s*(.*)$/);
      const guideHead = !g.mode ? "Ready" : m ? capital(m[1].toLowerCase()) : guide;
      const guideDetail = !g.mode
        ? "Choose a destination, find an object, or say “Paradise” to get started."
        : m
        ? m[2] || EXPLAIN[m[1]] || ""
        : "";
      const state = (g.mode && GUIDE_STATES.find(([re]) => re.test(guide))?.[1]) || "idle";

      const pict = !g.mode
        ? "idle"
        : state === "stop"
        ? "stop"
        : state === "done"
        ? "done"
        : state === "warn" || /^(?:THINKING|SEARCHING|NO |NOT )|^SCANNING: (?:hold|next)/.test(guide)
        ? "wait"
        : "arrow";

      if (pict === "arrow") {
        let turn = 0;
        const hand = /^REACH/.test(guide) && guide.match(/\b(left|right|up|down)\b/i);
        const angled = guide.match(/\b(left|right)\b\s+(\d+)°/i);
        if (hand) turn = { left: -90, right: 90, up: 0, down: 180 }[hand[1].toLowerCase()];
        else if (angled) turn = (angled[1].toLowerCase() === "left" ? -1 : 1) * Math.min(180, Number(angled[2]));
        g.dialTurn += ((((turn - g.dialTurn) % 360) + 540) % 360) - 180;
      }

      const showHeard = !!(g.heard && now - g.heard.at < 10000);
      const result = g.heard?.result === "listening…" && now >= g.armedUntil ? "listened: nothing more said" : g.heard?.result;
      const heardText = showHeard ? `Heard: “${g.heard.text}”${result ? ` → ${result}` : ""}` : "";

      if (g.mode && g.task.at && !g.task.done && (/^TOUCHING/.test(guide) || ((g.mode.kind === "place" || g.mode.kind === "find") && /^ARRIVED/.test(guide)))) {
        g.task.done = now;
      }
      const modeS = g.mode && g.task.at ? `${g.task.done ? "done in " : ""}${clock((g.task.done || now) - g.task.at)}` : "";

      const s = g.mode?.kind === "find" ? g.shownScan : null;
      const meant = g.mode?.kind === "find" ? g.aiAsk.meant : null;
      const liveScan = !!(s && g.scan === s && (s.phase === "turn" || s.phase === "look"));
      const looked = s ? Math.min(s.i, SCAN_STOPS) : 0;

      const phoneOk = now - g.lastEyes < 1000;
      const bOk = fresh(g.beacon, now);
      const beaconClass = `dev${bOk && g.beacon.acc <= 50 ? " ok" : bOk && g.beacon.acc > 50 ? " warn" : !bOk && g.beacon ? " bad" : ""}`;
      const beaconTitle = !g.beacon
        ? "Beacon: not connected (open the beacon link on the other phone)"
        : !bOk
        ? "Beacon: no position for over 30 s"
        : `Beacon: ±${g.beacon.acc.toFixed(0)} m${g.beacon.acc > 50 ? " (too rough: turn on Precise Location)" : ""}`;

      const pos = (p) => (p ? `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)} ±${p.acc.toFixed(0)} m, ${((now - p.at) / 1000).toFixed(0)} s old` : "—");
      const infoText =
        `guide:   ${guide}\n` +
        `phone:   ${g.lastEyes < 0 ? "no messages yet" : `last message ${(now - g.lastEyes).toFixed(0)} ms ago`}\n` +
        `heading: ${g.heading === null ? "— (no compass yet)" : `${to360(g.heading).toFixed(0)}° magnetic`}\n` +
        `you:     ${pos(g.wearer)}\nbeacon:  ${pos(g.beacon)}\n` +
        `route:   ${!routeOnRef.current ? "off (straight line)" : g.route?.off != null ? `${g.routeAsk.info} · ${Math.round(g.route.off)} m from it` : g.routeAsk.info}\n` +
        `camera:  ${(now - g.latestObjectsAt < 1500 ? g.latestObjects : []).map((o) => `${o.label} ${o.distance ? o.distance.toFixed(1) + " m" : ""}`).join(", ") || "nothing"}\n` +
        `waymo classifier: ${g.waymoBest && now - g.waymoBest.at < 3000 ? `best ${Math.round(g.waymoBest.prob * 100)}% (sure at ${WAYMO_SURE * 100}%)` : "—"}\n` +
        `object finder: ${g.finder.info} (door handle)\n` +
        `detector: ${g.mode?.kind === "find" || waymoSeeking(now) ? g.seek.info : "— (find mode, or near the Waymo)"}\n` +
        `arrived?: ${g.mode?.kind === "find" || waymoSeeking(now) ? g.arriveAsk.info : "— (find mode, or near the Waymo)"}\n` +
        `ai:      ${g.aiAsk.info}\n` +
        `command: ${g.commandAsk.info}\n` +
        `speaker: ${voiceOnRef.current ? g.narrator.info : "off"}\n` +
        `video:   ${videoLive(now) ? g.rtc.info : now - g.previewAt < 2000 ? "small frames through the server (no live video yet)" : "—"}\n` +
        `depth:   ${now - g.depthSeen.at < 2000 ? `${g.depthSeen.text} · ${g.depthSeen.ms} ms` : "—"}${depthOnRef.current ? "" : " (not used: switched off)"}\n` +
        `hand:    ${g.handsSeen && now - g.handsSeen.at < 1000 ? `${g.handsSeen.list.length} in view` : "— (tracked only at the target)"}`;

      const activeChoiceIdx = CHOICES.findIndex((c, i) =>
        i === 0 ? g.mode?.kind === "waymo" : g.mode?.kind === "place" && g.mode.place === c
      );

      const nextUi = {
        inControl: g.inControl,
        guideState: state,
        guidePict: pict,
        dialTurn: `${g.dialTurn.toFixed(0)}deg`,
        guidanceState: !g.mode ? "Standing by" : state === "stop" ? "Obstacle detected" : state === "done" ? "Destination reached" : "Guidance active",
        guideHead,
        guideDetail,
        heardVisible: showHeard,
        heardText,
        sceneNote: ui.sceneNote,
        modeV: g.mode ? g.mode.name : "Nowhere yet",
        modeS,
        distV: g.mode ? g.distanceShown : "—",
        distS: g.mode && g.distanceBy ? SOURCES[g.distanceBy] || g.distanceBy : "",
        obsV: obs ? `${capital(obs.label)}${obs.distance != null ? ` · ${obs.distance.toFixed(1)} m` : ""}` : "None",
        obsS: !obs ? "" : reaching ? "ignored while reaching" : obs.src === "depth" ? "seen by the depth model" : "seen by the camera",
        obsAlert: !!obs && !reaching,
        feedLive: now - g.previewAt < 2000 || videoLive(now),
        phoneClass: `dev${phoneOk ? " ok" : g.lastEyes > 0 ? " bad" : ""}`,
        beaconClass,
        beaconTitle,
        rideVisible: g.mode?.kind === "waymo",
        rideText: g.mode?.kind === "waymo" ? `${RIDE[g.rideStage] || ""}${anyCarRef.current ? " (demo: any car counts as the Waymo)" : ""}` : "",
        rideStepIdx: g.mode?.kind === "waymo" ? RIDE_STEPS.indexOf(g.rideStage) : -1,
        scanVisible: !!(s || meant),
        aiMeantVisible: !!meant,
        aiMeantText: meant ? `AI: “${meant.asked}” means ${meant.what}. ${meant.reason}` : "",
        ringVisible: !!s,
        ringLive: liveScan,
        ringLooked: looked,
        ringCurrent: s ? s.i % SCAN_STOPS : 0,
        ringHub: s ? (g.scan === s ? (s.phase === "done" ? "Not found" : `Looking round\n${looked} of ${SCAN_STOPS}`) : "Found it") : "",
        aiPick: s ? `Detector: ${g.seek.info}` : "",
        aiWhy: s ? (s.phase === "done" ? `. ${capital(s.why)}.` : ". YOLOv8n on the laptop; it counts once it's in 3 of 5 frames.") : "",
        infoText,
        activeChoiceIdx,
      };

      const serialized = JSON.stringify(nextUi);
      if (serialized !== uiJsonRef.current) {
        uiJsonRef.current = serialized;
        setUi((prev) => ({ ...nextUi, sceneNote: prev.sceneNote }));
      }
    };

    const guideTick = () => {
      const now = performance.now();
      const g = gRef.current;
      if (g.cam && now - g.cam.at > 20000 && g.arrived !== g.cam.by) g.cam = null;
      const phoneOk = now - g.lastEyes < 1000;
      const compassOk = g.heading !== null && now - g.headingAt < 1000;
      const obs = g.obstacle && now - g.obstacle.at < OBSTACLE_HOLD ? g.obstacle : null;
      const say = (text) => showStatus(text, obs);

      if (!g.mode) return say("waiting for a choice (press a Joy-Con button: 1 = Waymo, 2+ = places)");

      if (!phoneOk || !compassOk) {
        if (now >= g.nextPulse) {
          g.nextPulse = now + 1600;
          playPattern("search");
        }
        return say(phoneOk ? "NO COMPASS from the chest phone (allow motion access)" : "NO SIGNAL from the chest phone");
      }

      if (g.detour) g.detourAt = now;
      const camTarget = (ms) => g.cam && (now - g.cam.at < ms + (now - g.detourAt < 6000 ? 10000 : 0) || g.arrived === g.cam.by);

      const reaching = g.arrived === "handle" || g.arrived === "thing";
      const scanning =
        (g.mode.kind === "find" || (g.mode.kind === "waymo" && waymoSeeking(now) && !gpsTo(g.beacon, now))) &&
        !camTarget(SEEK.MEMORY);
      if (obs && !reaching && !scanning && (obs.distance == null || obs.distance <= stopDistRef.current)) {
        g.detour = null;
        if (now >= g.obstacleNext) {
          g.obstacleNext = now + 1200;
          playPattern("obstacle");
        }
        g.nextPulse = now + 400;
        return say(`STOP: ${obs.label}${obs.distance != null ? ` ${obs.distance.toFixed(1)} m` : ""} ahead`);
      }

      let target = null;
      let distance = null;
      let by = null;
      let waiting = "";
      let onRoute = false;

      if (g.mode.kind === "test") {
        if (g.mode.heading === undefined) g.mode.heading = wrap180(g.heading + g.mode.turn);
        target = g.mode.heading;
        by = "test";
      }
      if (g.mode.kind === "place") {
        const spot = placeSpot(now);
        const gr = routeTo(spot, now) || gpsTo(spot, now);
        if (gr) {
          target = gr.heading;
          distance = gr.distance;
          by = "gps";
          onRoute = !!gr.route;
        } else waiting = "waiting for GPS";
      }
      if (g.mode.kind === "waymo") {
        if (fresh(g.beacon, now) && g.rideStage === "requested") g.rideStage = "here";
        const gr = fresh(g.beacon, now) ? routeTo(g.beacon, now) || gpsTo(g.beacon, now) : null;
        if (waymoSeeking(now)) {
          if (g.mode.found) return say("ARRIVED: at the Waymo");
          if (camTarget(SEEK.MEMORY) && g.cam.by === "thing") {
            target = g.cam.heading;
            distance = g.cam.distance;
            by = "thing";
            g.scan = null;
            g.rideStage = "found";
          } else if (gr) {
            target = gr.heading;
            distance = gr.distance;
            by = "gps";
            onRoute = !!gr.route;
          } else if (now < g.echoUntil) waiting = "the Waymo";
          else {
            if (!g.scan) newScan(now);
            return scanTick(now, say);
          }
        } else if (camTarget(2000)) {
          target = g.cam.heading;
          distance = g.cam.distance;
          by = g.cam.by;
        } else if (gr) {
          target = gr.heading;
          distance = gr.distance;
          by = "gps";
          onRoute = !!gr.route;
        } else waiting = fresh(g.beacon, now) ? "waiting for GPS" : "waiting for the Waymo's location (beacon)";
        if (g.cam && !g.connectedBuzzed && now >= g.echoUntil) {
          g.connectedBuzzed = true;
          g.rideStage = "found";
          playPattern("connected");
          g.nextPulse = now + 600;
        }
      }
      if (g.mode.kind === "find" && g.mode.prompt === null) {
        if (now - g.task.at > 15000) settleWhat(null, "the AI didn't answer");
        return say(`THINKING: what to look for, for "${g.mode.asked}"`);
      }
      if (g.mode.kind === "find" && !g.mode.coco) {
        if (!g.mode.refused && now >= g.echoUntil) {
          g.mode.refused = true;
          playPattern("search", "can't look for that");
          narrate(`I can't look for ${g.mode.what}.`, true);
        }
        return say(`CAN'T FIND: "${g.mode.what}" isn't one of the detector's kinds of thing (cup, bottle, phone, chair, laptop…)`);
      }
      if (g.mode.kind === "find" && g.mode.found) return say(`ARRIVED: the ${g.mode.what} is within reach`);
      if (g.mode.kind === "find") {
        if (camTarget(SEEK.MEMORY)) {
          target = g.cam.heading;
          distance = g.cam.distance;
          by = "thing";
          g.scan = null;
        } else if (now < g.echoUntil) waiting = `the ${g.mode.what}`;
        else {
          if (!g.scan) newScan(now);
          return scanTick(now, say);
        }
        if (g.cam && !g.connectedBuzzed && now >= g.echoUntil) {
          g.connectedBuzzed = true;
          playPattern("connected");
          g.nextPulse = now + 600;
        }
      }

      g.distanceShown = distance == null ? "—" : `${distance.toFixed(by === "gps" ? 0 : 1)} m`;
      g.distanceBy = distance == null ? "" : onRoute ? "route" : by;
      g.sceneAim = target === null ? null : { heading: target, distance, by, at: now };
      if (target === null) {
        if (now >= g.nextPulse) {
          g.nextPulse = now + 1600;
          playPattern("search");
        }
        return say(`SEARCHING: ${waiting}`);
      }

      if (by === "thing") {
        const r = arriveTick(now, say, distance);
        if (r !== undefined) return r;
      }

      if (g.arrived && g.arrived !== by) g.arrived = false;
      if (distance != null && by !== "thing") {
        const radius = by === "handle" ? 0.8 : by === "object" ? 1.0 : arriveRef.current;
        if (!g.arrived && distance <= radius) {
          g.arrived = by;
          playPattern("arrived");
          Object.assign(g.reach, { startAt: now + 1000, next: 0, touched: false, view: null });
          if (g.mode.kind === "waymo" && by === "handle") g.rideStage = "door";
        } else if (g.arrived && distance > radius + (by === "gps" ? 3 : reaching ? 1 : 0.5)) {
          g.arrived = false;
        }
        if (g.arrived === "handle" && REACH) return say("ARRIVED at the door handle");
        if (g.arrived === "handle") return say("ARRIVED at the door handle");
        if (g.arrived) return say(by === "object" ? "AT THE CAR: turn slowly along it to find the door handle" : "ARRIVED");
      }

      if (!scanning) {
        const tErr = wrap180(target - g.heading);
        const facing = Math.abs(tErr) <= marginRef.current + 5;
        const b = facing || g.detour ? blocker(now, distance) : null;
        if (g.detour && b && now - g.detour.started > 1500 && b.distance < 1.6) g.detour = null;
        if (!g.detour && b) {
          const sides = [b.left, b.right].filter((v) => v != null);
          const pick = sides.length
            ? sides.reduce((a, c) => (Math.abs(c - tErr) < Math.abs(a - tErr) ? c : a))
            : tErr <= 0
            ? -45
            : 45;
          g.detour = { heading: wrap180(g.heading + pick), label: b.label, distance: b.distance, started: now, clearSince: null, on: false };
        }
        if (g.detour) {
          if (b) g.detour.clearSince = null;
          else g.detour.clearSince ??= now;
          if ((g.detour.clearSince != null && now - g.detour.clearSince > ((g.detour.distance + 0.8) / 0.8) * 1000) || now - g.detour.started > 15000) {
            g.detour = null;
          }
        }
        if (g.detour) {
          const dErr = wrap180(g.detour.heading - g.heading);
          const what = g.detour.label === "something" ? "an obstacle" : `the ${g.detour.label}`;
          g.detour.on = Math.abs(dErr) <= 8 + (g.detour.on ? 5 : 0);
          const text = g.detour.on
            ? `GO AROUND: walk past ${what}`
            : `GO AROUND: bear ${dErr < 0 ? "left" : "right"} ${Math.abs(dErr).toFixed(0)}° (${what} ahead)`;
          if (now < g.nextPulse) return say(text);
          g.nextPulse = now + 100;
          if (g.detour.on) playPattern("approach");
          else playPattern(dErr < 0 ? "left" : "right");
          return say(text);
        }
      }

      const err = wrap180(target - g.heading);
      g.onTarget = Math.abs(err) <= marginRef.current + (g.onTarget ? 5 : 0);
      const toLeft = err < 0;
      const seen = by !== "thing" || now - g.cam.at < 600;
      const walking = "APPROACHING";
      const turning = `TURN ${toLeft ? "LEFT" : "RIGHT"} ${Math.abs(err).toFixed(0)}°${seen ? "" : " (where it was)"}`;
      if (now < g.nextPulse) return say(g.onTarget ? walking : turning);
      g.nextPulse = now + 100;
      if (g.onTarget) {
        playPattern("approach");
        return say(walking);
      }
      playPattern(toLeft ? "left" : "right");
      say(turning);
    };

    const startVideo = () => {
      const g = gRef.current;
      g.rtc.pc?.close();
      const pc = (g.rtc.pc = new RTCPeerConnection({ iceServers: ICE }));
      g.rtc.id = `${g.rtcPage}-${++g.rtc.n}`;
      g.rtc.at = performance.now();
      let answered;
      g.rtc.answered = new Promise((r) => (answered = r));
      g.rtc.answered.resolve = answered;
      const line = pc.addTransceiver("video", { direction: "recvonly" });
      try {
        const rank = (c) => (/h264/i.test(c.mimeType) ? 0 : /vp8/i.test(c.mimeType) ? 1 : 2);
        const codecs = RTCRtpReceiver.getCapabilities?.("video")?.codecs;
        if (codecs?.length) line.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
      } catch {}
      try { line.receiver.jitterBufferTarget = 0; } catch {}
      try { line.receiver.playoutDelayHint = 0; } catch {}
      pc.ontrack = (e) => {
        const fv = feedVideoRef.current;
        if (fv) {
          fv.srcObject = e.streams[0] || new MediaStream([e.track]);
          fv.play().catch(() => {});
        }
      };
      pc.onicecandidate = (e) => {
        if (e.candidate) sendWs({ type: "rtc", page: g.rtcPage, pc: g.rtc.id, candidate: e.candidate.toJSON() });
      };
      pc.createOffer()
        .then((o) => pc.setLocalDescription(o))
        .then(() => sendWs({ type: "rtc", page: g.rtcPage, pc: g.rtc.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } }))
        .catch(() => {});
    };

    const guideTimer = setInterval(guideTick, 50);
    const carsTimer = setInterval(() => sendWs({ type: "want-cars", to: "eyes" }), 1000);
    const finderTimer = setInterval(() => {
      const now = performance.now();
      const g = gRef.current;
      const ws = wsRefHolder.current?.current;
      const nearCar =
        g.mode?.kind === "waymo" &&
        g.cam &&
        (now - g.cam.at < 4000 || g.arrived === g.cam.by) &&
        g.cam.distance != null &&
        g.cam.distance <= HANDLE_RANGE &&
        !waymoSeeking(now);
      const prompt = nearCar ? "a car door handle." : null;
      if (!prompt || ws?.readyState !== 1 || now < g.finder.retryAt || g.heading === null || now - g.lastEyes > 1000) return;
      if (g.finder.waiting && now - g.finder.waiting.at < 5000) return;
      g.finder.waiting = { id: ++g.finder.nextId, at: now, heading: g.heading, mode: g.mode };
      ws.send(JSON.stringify({ type: "frame-please", to: "eyes", id: g.finder.nextId, prompt }));
    }, 100);

    const detectTimer = setInterval(() => {
      const now = performance.now();
      const g = gRef.current;
      const ws = wsRefHolder.current?.current;
      if (!g.inControl || (g.mode?.kind !== "find" && !waymoSeeking(now)) || !g.mode.coco || g.mode.found || ws?.readyState !== 1 || g.heading === null || !g.lastFrame?.focal) return;
      if ((g.seek.waiting && now - g.seek.waiting.at < 2000) || now - g.seek.sentAt < SEEK.EVERY) return;
      let image = null;
      if (videoLive(now)) image = grabVideo(640)?.image;
      else if (now - g.previewAt < 500 && g.previewAt !== g.seek.lastPreview) {
        g.seek.lastPreview = g.previewAt;
        image = g.feedImg?.src;
      }
      if (!image) return;
      g.seek.sentAt = now;
      g.seek.waiting = { id: ++g.seek.nextId, at: now, heading: g.heading, mode: g.mode, focal960: g.lastFrame.focal, pitch: g.lastFrame.pitch || 0 };
      ws.send(JSON.stringify({ type: "detect", to: "server", id: g.seek.nextId, image }));
    }, 20);

    const rtcCheckTimer = setInterval(() => {
      const now = performance.now();
      const g = gRef.current;
      const ws = wsRefHolder.current?.current;
      if (!window.RTCPeerConnection || ws?.readyState !== 1 || now - g.lastEyes > 2000) return;
      if (videoLive(now)) {
        if (g.inControl) ws.send(JSON.stringify({ type: "video-ok" }));
        return;
      }
      if (now - g.rtc.at > 6000 && now - g.rtc.frameAt > 2500) startVideo();
    }, 500);

    const rtcStatsTimer = setInterval(async () => {
      const g = gRef.current;
      if (!g.rtc.pc || !videoLive(performance.now())) return;
      try {
        const stats = await g.rtc.pc.getStats();
        let inbound = null;
        let pair = null;
        stats.forEach((r) => {
          if (r.type === "inbound-rtp" && r.kind === "video") inbound = r;
          if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
        });
        const codec = inbound?.codecId && stats.get(inbound.codecId)?.mimeType?.replace("video/", "");
        const local = pair && stats.get(pair.localCandidateId)?.candidateType;
        g.rtc.info =
          `live (WebRTC${codec ? `, ${codec}` : ""}) · ${inbound?.frameWidth ?? "?"}×${inbound?.frameHeight ?? "?"} · ` +
          `${Math.round(inbound?.framesPerSecond ?? 0)} fps` +
          `${pair?.currentRoundTripTime != null ? ` · ${Math.round(pair.currentRoundTripTime * 1000)} ms round trip` : ""}` +
          `${local === "relay" ? " · through a relay" : local === "host" ? " · same network" : ""}`;
      } catch {}
    }, 1000);

    const depthTimer = setInterval(() => {
      const now = performance.now();
      const g = gRef.current;
      const ws = wsRefHolder.current?.current;
      if (!g.inControl || !videoLive(now) || ws?.readyState !== 1 || !g.lastFrame) return;
      if ((g.depthAsk.waiting && now - g.depthAsk.at < 1500) || now - g.depthAsk.at < 150) return;
      const shot = grabVideo();
      if (!shot) return;
      ws.send(
        JSON.stringify({
          type: "depth-frame",
          to: "server",
          image: shot.image,
          cam: { focal: shot.focal, camH: g.lastFrame.camH, pitch: g.lastFrame.pitch },
        })
      );
      Object.assign(g.depthAsk, { waiting: true, at: now });
    }, 30);

    return () => {
      clearInterval(guideTimer);
      clearInterval(carsTimer);
      clearInterval(finderTimer);
      clearInterval(detectTimer);
      clearInterval(rtcCheckTimer);
      clearInterval(rtcStatsTimer);
      clearInterval(depthTimer);
    };
  }, [narrate, playPattern, sendWs, settleWhat]);

  // Video frame watcher + Scene canvas renderer
  useEffect(() => {
    const sceneEl = sceneCanvasRef.current;
    if (!sceneEl) return;
    const sctx = sceneEl.getContext("2d");
    const scn = { w: 0, h: 0, dpr: 1, zoom: 8, aimA: 0, aimR: 0, hadAim: false, last: 0, note: "" };
    let ink = {};

    const sceneFit = () => {
      const r = sceneEl.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      Object.assign(scn, { w: r.width, h: r.height, dpr });
      const w = Math.round(r.width * dpr);
      const h = Math.round(r.height * dpr);
      if (sceneEl.width !== w || sceneEl.height !== h) {
        sceneEl.width = w;
        sceneEl.height = h;
      }
      const css = getComputedStyle(document.documentElement);
      const v = (n, d) => css.getPropertyValue(n).trim() || d;
      ink = {
        teal: v("--teal", "#1ee3cf"),
        sky: v("--sky", "#3d8bff"),
        stop: v("--stop", "#ff5f57"),
        go: v("--go", "#34d399"),
        text: v("--text", "#eef3f8"),
        muted: v("--muted", "#8b98a9"),
        surface: v("--surface", "#111821"),
        font: v("--font", "sans-serif"),
      };
      scn.last = 0;
    };

    const ro = new ResizeObserver(sceneFit);
    ro.observe(sceneEl);
    sceneFit();

    const pill = (c, x, y, w, h) => {
      c.beginPath();
      if (c.roundRect) c.roundRect(x, y, w, h, h / 2);
      else c.rect(x, y, w, h);
    };

    let rafScene = 0;
    let rafVideo = 0;

    const watchVideo = () => {
      rafVideo = requestAnimationFrame(watchVideo);
      const now = performance.now();
      const v = feedVideoRef.current;
      const g = gRef.current;
      if (v && v.readyState >= 2 && v.currentTime !== g.rtc.time) {
        g.rtc.time = v.currentTime;
        g.rtc.frameAt = now;
      }
      if (!videoLive(now) || !v?.videoWidth) return;
      const s = 360 / Math.max(v.videoWidth, v.videoHeight);
      drawFeed(null, Math.round(v.videoWidth * s), Math.round(v.videoHeight * s));
    };

    const drawScene = (t) => {
      rafScene = requestAnimationFrame(drawScene);
      const { w, h, dpr } = scn;
      if (!w || !h || t - scn.last < 32) return;
      scn.last = t;
      const c = sctx;
      const now = performance.now();
      const TAU = Math.PI * 2;
      const g = gRef.current;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);

      const guideEl = document.getElementById("guide");
      const state = guideEl?.dataset.state || "idle";
      const stopped = state === "stop";
      const done = state === "done";
      const live = now - g.lastEyes < 1000;
      const compass = live && g.heading !== null && now - g.headingAt < 1000;

      const ox = w / 2;
      const oy = h - clamp(h * 0.14, 56, 110);
      const R = Math.max(90, Math.min(oy - clamp(h * 0.27, 130, 210), w / 2 - 28));

      const aim = g.mode && compass && g.sceneAim && (now - g.sceneAim.at < 400 || (stopped && now - g.sceneAim.at < 8000)) ? g.sceneAim : null;
      const obs = g.obstacle && now - g.obstacle.at < OBSTACLE_HOLD ? g.obstacle : null;
      const fromYolo = now - g.latestObjectsAt < 1500;
      const things = !compass
        ? []
        : fromYolo
        ? g.latestObjects.map((o) => ({ ...o, obstacle: isObstacle(o), avoid: isInTheWay(o), target: isTarget(o) }))
        : now - g.previewAt < 1500
        ? g.feedBoxes.map((b) => ({ ...b, box: [b.x1, b.y1, b.x2, b.y2] }))
        : [];
      const fr = fromYolo && g.lastFrame ? g.lastFrame : g.previewCam?.focal && g.feedImg?.width ? { w: g.feedImg.width, focal: g.previewCam.focal } : g.lastFrame;

      let want = aim?.distance != null ? clamp(aim.distance * 1.35, 5, 600) : 8;
      for (const o of things) if (o.distance != null && o.distance < 12) want = Math.max(want, Math.min(o.distance * 1.25, 12));
      scn.zoom += (want - scn.zoom) * 0.08;
      const Z = scn.zoom;
      const L7 = Math.log(7);
      const rOf = (d) => (R * Math.log1p((6 * Math.max(0, d)) / Z)) / L7;
      const at = (a, d) => {
        const r = Math.min(rOf(d), R * 1.02);
        const q = rad(a);
        return [ox + Math.sin(q) * r, oy - Math.cos(q) * r];
      };

      c.lineWidth = 1;
      c.font = `500 11px ${ink.font}`;
      c.textAlign = "right";
      c.textBaseline = "alphabetic";
      let lastR = 0;
      for (const d of SCENE_RINGS) {
        const r = rOf(d);
        if (r > R * 1.001) break;
        if (r - lastR < 38) continue;
        lastR = r;
        const k = 1 - (r / R) * 0.6;
        c.strokeStyle = `rgba(150, 180, 230, ${0.18 * k})`;
        c.beginPath();
        c.arc(ox, oy, r, 0, TAU);
        c.stroke();
        const q = rad(-58);
        c.fillStyle = rgba(ink.muted, 0.6 * k);
        c.fillText(`${d} m`, ox + Math.sin(q) * r - 5, oy - Math.cos(q) * r - 5);
      }

      if (compass) {
        const grad = c.createRadialGradient(ox, oy, 0, ox, oy, R);
        grad.addColorStop(0, rgba(ink.sky, 0.13));
        grad.addColorStop(1, rgba(ink.sky, 0));
        c.fillStyle = grad;
        c.beginPath();
        c.moveTo(ox, oy);
        c.arc(ox, oy, R, rad(-90 - SCENE_FOV), rad(-90 + SCENE_FOV));
        c.closePath();
        c.fill();
        if (lastR) {
          const q = rad(-g.heading);
          const nx = ox + Math.sin(q) * lastR;
          const ny = oy - Math.cos(q) * lastR;
          if (nx > 12 && nx < w - 12 && ny > 12 && ny < h - 12) {
            c.fillStyle = ink.surface;
            c.beginPath();
            c.arc(nx, ny, 9, 0, TAU);
            c.fill();
            c.fillStyle = rgba(ink.muted, 0.9);
            c.font = `600 10px ${ink.font}`;
            c.textAlign = "center";
            c.textBaseline = "middle";
            c.fillText("N", nx, ny + 0.5);
          }
        }
      }

      const dz = compass && depthOnRef.current && g.depthAround && now - g.depthAround.at < 800 ? g.depthAround.around : null;
      if (dz && dz.distance <= AVOID_AT) {
        const r = rOf(dz.distance);
        const a1 = (dz.left ?? -30) * 0.8;
        const a2 = (dz.right ?? 30) * 0.8;
        c.lineCap = "round";
        c.lineWidth = 12;
        c.strokeStyle = rgba(ink.stop, dz.distance <= stopDistRef.current ? 0.5 : 0.26);
        c.beginPath();
        c.arc(ox, oy, r, rad(-90 + a1), rad(-90 + a2));
        c.stroke();
      }

      c.font = `500 12px ${ink.font}`;
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      for (const o of things) {
        if (o.distance == null || !Number.isFinite(o.angle)) continue;
        let l = o.angle - 3;
        let r = o.angle + 3;
        if (o.box && fr?.focal && fr.w) {
          const half = clamp((deg((o.box[2] - 0.5) * fr.w, fr.focal) - deg((o.box[0] - 0.5) * fr.w, fr.focal)) / 2, 1.5, 30);
          l = o.angle - half;
          r = o.angle + half;
        }
        const [x1, y1] = at(l, o.distance);
        const [x2, y2] = at(r, o.distance);
        const cx = (x1 + x2) / 2;
        const cy = (y1 + y2) / 2;
        const bw = clamp(Math.hypot(x2 - x1, y2 - y1), 18, 150);
        const bd = clamp(bw * 0.4, 12, 28);
        const col = o.obstacle || o.avoid ? ink.stop : o.target ? ink.teal : null;
        c.save();
        c.translate(cx, cy);
        c.rotate(rad(o.angle));
        c.beginPath();
        if (c.roundRect) c.roundRect(-bw / 2, -bd / 2, bw, bd, Math.min(10, bd / 2));
        else c.rect(-bw / 2, -bd / 2, bw, bd);
        c.fillStyle = col ? rgba(col, o.obstacle ? 0.4 : 0.22) : "rgba(139, 152, 169, 0.2)";
        c.fill();
        c.lineWidth = 1.25;
        c.strokeStyle = col ? rgba(col, 0.85) : "rgba(170, 186, 206, 0.4)";
        c.stroke();
        c.restore();
        if (!o.target) {
          c.fillStyle = col ? rgba(col, 0.95) : rgba(ink.muted, 0.95);
          c.fillText(`${capital(vehicleName(o))} · ${o.distance.toFixed(1)} m`, clamp(cx, 60, w - 60), Math.min(cy + bd / 2 + 16, h - 8));
        }
      }

      if (compass && g.mode?.kind === "find" && g.scan && (g.scan.phase === "turn" || g.scan.phase === "look")) {
        const r = clamp(h - oy - 22, 46, 88);
        for (let i = 0; i < SCAN_STOPS; i++) {
          const q = rad(wrap180(g.scan.start + (i * 360) / SCAN_STOPS - g.heading));
          const x = ox + Math.sin(q) * r;
          const y = oy - Math.cos(q) * r;
          c.fillStyle = i < g.scan.i ? ink.teal : i === g.scan.i ? ink.text : "rgba(150, 180, 230, 0.22)";
          c.beginPath();
          c.arc(x, y, i === g.scan.i ? 5 : 3.5, 0, TAU);
          c.fill();
          if (i === g.scan.i) {
            c.strokeStyle = rgba(ink.teal, 0.6);
            c.lineWidth = 2;
            c.beginPath();
            c.arc(x, y, 10, 0, TAU);
            c.stroke();
          }
        }
      }

      if (aim) {
        const a = wrap180(aim.heading - g.heading);
        const r = Math.min(rOf(aim.distance ?? Z * 0.62), R);
        if (!scn.hadAim) {
          scn.aimA = a;
          scn.aimR = r;
        } else {
          scn.aimA += wrap180(a - scn.aimA) * 0.22;
          scn.aimR += (r - scn.aimR) * 0.18;
        }
        scn.hadAim = true;
        const q = rad(scn.aimA);
        const T = [clamp(ox + Math.sin(q) * scn.aimR, 26, w - 26), clamp(oy - Math.cos(q) * scn.aimR, 26, h - 20)];
        const S = [ox, oy - 22];
        const unit = (p, q2) => {
          const dx = q2[0] - p[0];
          const dy = q2[1] - p[1];
          const l = Math.hypot(dx, dy) || 1;
          return [dx / l, dy / l, l];
        };
        const path = new Path2D();
        path.moveTo(S[0], S[1]);
        const D = g.detour && !stopped && !done ? at(wrap180(g.detour.heading - g.heading), Math.min((g.detour.distance ?? 1) + 1, Z * 0.7)) : null;
        if (D) {
          const [ux, uy] = unit(S, T);
          const l1 = unit(S, D)[2];
          const l2 = unit(D, T)[2];
          path.bezierCurveTo(S[0], S[1] - l1 * 0.4, D[0] - ux * l1 * 0.3, D[1] - uy * l1 * 0.3, D[0], D[1]);
          path.bezierCurveTo(D[0] + ux * l2 * 0.35, D[1] + uy * l2 * 0.35, T[0], T[1], T[0], T[1]);
        } else {
          const [, , L] = unit(S, T);
          const up = L * 0.42 * clamp(((S[1] - T[1]) / L) * 0.5 + 0.5, 0.15, 1);
          path.bezierCurveTo(S[0], S[1] - up, T[0] + (S[0] - T[0]) * 0.25, T[1] + (S[1] - up - T[1]) * 0.25, T[0], T[1]);
        }
        const col = stopped ? ink.stop : done ? ink.go : null;
        const grad =
          col ||
          (() => {
            const gr = c.createLinearGradient(S[0], S[1], T[0], T[1]);
            gr.addColorStop(0, ink.teal);
            gr.addColorStop(1, ink.sky);
            return gr;
          })();
        c.lineCap = "round";
        c.lineJoin = "round";
        c.strokeStyle = grad;
        if (stopped) {
          c.globalAlpha = 0.22;
          c.lineWidth = 4;
          c.setLineDash([2, 9]);
          c.stroke(path);
          c.setLineDash([]);
          const hy = oy - Math.max(34, rOf(obs?.distance ?? 0.6) - 6);
          c.globalAlpha = 0.16;
          c.lineWidth = 20;
          c.beginPath();
          c.moveTo(S[0], S[1]);
          c.lineTo(ox, hy);
          c.stroke();
          c.globalAlpha = 1;
          c.lineWidth = 5;
          c.stroke();
          c.lineWidth = 6;
          c.beginPath();
          c.moveTo(ox - 24, hy - 6);
          c.lineTo(ox + 24, hy - 6);
          c.stroke();
        } else {
          for (const [lw, al] of [[24, 0.09], [12, 0.2], [5, 1]]) {
            c.globalAlpha = al;
            c.lineWidth = lw;
            c.stroke(path);
          }
          if (state === "go") {
            c.globalAlpha = 0.5;
            c.strokeStyle = "#ffffff";
            c.lineWidth = 2;
            c.setLineDash([3, 22]);
            c.lineDashOffset = -(now / 40) % 25;
            c.stroke(path);
            c.setLineDash([]);
            c.lineDashOffset = 0;
          }
        }
        c.globalAlpha = 1;
        const pc = col || ink.teal;
        if (done) {
          for (const off of [0, 0.5]) {
            const p = (now / 1600 + off) % 1;
            c.strokeStyle = rgba(ink.go, 0.55 * (1 - p));
            c.lineWidth = 2;
            c.beginPath();
            c.arc(T[0], T[1], 12 + p * 46, 0, TAU);
            c.stroke();
          }
        }
        c.fillStyle = rgba(pc, 0.16);
        c.beginPath();
        c.arc(T[0], T[1], 19, 0, TAU);
        c.fill();
        c.fillStyle = ink.surface;
        c.beginPath();
        c.arc(T[0], T[1], 10, 0, TAU);
        c.fill();
        c.strokeStyle = pc;
        c.lineWidth = 3.5;
        c.stroke();
        c.fillStyle = ink.text;
        c.beginPath();
        c.arc(T[0], T[1], 3.5, 0, TAU);
        c.fill();

        const name =
          aim.by === "handle"
            ? "Door handle"
            : g.mode.kind === "find"
            ? capital(g.mode.what || "")
            : g.mode.kind === "test"
            ? "Test heading"
            : g.mode.name;
        const dist = aim.distance != null ? g.distanceShown : "";
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.font = `600 13px ${ink.font}`;
        const nw = c.measureText(name).width;
        c.font = `400 13px ${ink.font}`;
        const dw = dist ? c.measureText(dist).width + 8 : 0;
        const cw = nw + dw + 26;
        const ch = 30;
        const right = T[0] >= ox ? T[0] + 24 + cw < w - 12 : T[0] - 24 - cw < 12;
        const cx = right ? T[0] + 24 : T[0] - 24 - cw;
        const cy = clamp(T[1] - ch / 2, 8, h - ch - 8);
        pill(c, cx, cy, cw, ch);
        c.fillStyle = "rgba(12, 17, 24, 0.9)";
        c.fill();
        c.lineWidth = 1;
        c.strokeStyle = rgba(pc, 0.5);
        c.stroke();
        c.fillStyle = ink.text;
        c.font = `600 13px ${ink.font}`;
        c.fillText(name, cx + 13, cy + ch / 2 + 0.5);
        if (dist) {
          c.fillStyle = ink.muted;
          c.font = `400 13px ${ink.font}`;
          c.fillText(dist, cx + 13 + nw + 8, cy + ch / 2 + 0.5);
        }
      } else {
        scn.hadAim = false;
      }

      const wc = stopped ? ink.stop : done ? ink.go : ink.teal;
      const halo = c.createRadialGradient(ox, oy, 0, ox, oy, 66);
      halo.addColorStop(0, rgba(wc, compass ? 0.24 : 0.08));
      halo.addColorStop(1, rgba(wc, 0));
      c.fillStyle = halo;
      c.beginPath();
      c.arc(ox, oy, 66, 0, TAU);
      c.fill();
      c.fillStyle = ink.surface;
      c.beginPath();
      c.arc(ox, oy, 21, 0, TAU);
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = compass ? rgba(wc, 0.55) : "rgba(238, 243, 248, 0.14)";
      c.stroke();
      c.beginPath();
      c.moveTo(ox, oy - 10.5);
      c.lineTo(ox + 8.5, oy + 8.5);
      c.lineTo(ox, oy + 4);
      c.lineTo(ox - 8.5, oy + 8.5);
      c.closePath();
      c.lineJoin = "round";
      c.lineWidth = 2.5;
      c.fillStyle = c.strokeStyle = compass ? ink.text : rgba(ink.muted, 0.7);
      c.fill();
      c.stroke();

      const n = things.length;
      const note = !live
        ? g.lastEyes < 0
          ? "Waiting for the chest camera"
          : "The chest camera went quiet"
        : !compass
        ? "Waiting for the chest compass"
        : `Up is where the chest faces · ${n ? `${n} thing${n > 1 ? "s" : ""} in view` : "nothing in view"}`;
      if (note !== scn.note) {
        scn.note = note;
        setUi((prev) => ({ ...prev, sceneNote: note }));
      }
    };

    rafVideo = requestAnimationFrame(watchVideo);
    rafScene = requestAnimationFrame(drawScene);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(rafVideo);
      cancelAnimationFrame(rafScene);
    };
  }, [drawFeed]);

  const toggleAi = (next) => {
    setAiOn(next);
    saveStorage("paradise.gemini", next ? "on" : "off");
  };

  const toggleVoice = (next) => {
    setVoiceOn(next);
    saveStorage("paradise.voice", next ? "on" : "off");
    if (!next) hush();
  };

  const toggleDetails = (key, open) => {
    setOpenDetails((prev) => ({ ...prev, [key]: open }));
    saveStorage(`paradise.open.${key}`, open ? "1" : "");
  };

  const buzzLogText = [
    ...buzzLog.map((b) => `${b.text}${b.n > 1 ? ` ×${b.n}` : ""}`),
    ...(!joyStatus.L && !joyStatus.R ? ["Preview mode · Connect Joy-Cons to feel these signals."] : []),
  ].join("\n");

  const dockChoices = CHOICES.map((c, i) => ({ c, i, test: c.north !== undefined || c.east !== undefined }));

  return (
    <>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <defs>
          <filter id="soft" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>
        <symbol id="mark" viewBox="0 0 100 100">
          <rect x="1.5" y="1.5" width="97" height="97" rx="30" fill="#111113" stroke="#c6c5c0" strokeWidth="2" />
          <g fill="#ffd60a">
            <g filter="url(#soft)" opacity=".55">
              <circle cx="34.6" cy="50" r="11" />
              <circle cx="65.4" cy="50" r="11" />
            </g>
            <circle cx="34.6" cy="50" r="10.6" />
            <circle cx="65.4" cy="50" r="10.6" />
          </g>
        </symbol>
        <symbol id="i-arrow" viewBox="0 0 100 100">
          <path d="M50 18 76 50H60v32H40V50H24z" strokeLinejoin="round" strokeWidth="7" stroke="currentColor" />
        </symbol>
        <symbol id="i-stop" viewBox="0 0 100 100">
          <rect x="24" y="43" width="52" height="14" rx="7" />
        </symbol>
        <symbol id="i-done" viewBox="0 0 100 100">
          <path d="M27 52l15 15 31-33" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        </symbol>
        <symbol id="i-wait" viewBox="0 0 100 100">
          <circle cx="30" cy="50" r="7" />
          <circle cx="50" cy="50" r="7" />
          <circle cx="70" cy="50" r="7" />
        </symbol>
        <symbol id="i-dots" viewBox="0 0 100 100">
          <circle cx="36" cy="50" r="10" />
          <circle cx="64" cy="50" r="10" />
        </symbol>
      </svg>

      <header className="top bar">
        <a className="brand" href="/" aria-label="Paradise">
          <span className="brand-word">Paradise</span>
        </a>
        <div className="top-right">
          <div className="devices" role="group" aria-label="Devices">
            <span className={ui.phoneClass} id="phonePill" title="Chest camera">Camera</span>
            <span className={`dev${joyStatus.L ? " ok" : ""}`} id="joyLPill" title="Left wrist Joy-Con">Left</span>
            <span className={`dev${joyStatus.R ? " ok" : ""}`} id="joyRPill" title="Right wrist Joy-Con">Right</span>
            <span className={ui.beaconClass} id="beaconPill" title={ui.beaconTitle}>Beacon</span>
          </div>
          <button
            id="geminiBtn"
            className={`toggle${aiOn ? " ok" : ""}`}
            aria-pressed={aiOn}
            title="Gemini: understand requests, suggest where to look"
            onClick={() => toggleAi(!aiOn)}
          >
            {aiOn ? "Gemini on" : "Gemini off"}
          </button>
          <button
            id="voiceBtn"
            className={`toggle${voiceOn ? " ok" : ""}`}
            aria-pressed={voiceOn}
            title="Speak for the audience"
            onClick={() => toggleVoice(!voiceOn)}
          >
            {voiceOn ? "Voice on" : "Voice off"}
          </button>
          <button id="connect" className="btn light" onClick={connectJoyConClick}>
            Connect Joy-Con
          </button>
        </div>
      </header>

      <p className="banner warn" id="connectionHelp" role="status" hidden={!connectionHelp}>
        {connectionHelp}
      </p>
      <div className="banner info" id="takeover" role="status" hidden={ui.inControl}>
        <span>View only: another laptop page is guiding.</span>
        <button id="takeControl" className="btn light" onClick={takeControl}>
          Take control
        </button>
      </div>

      <main className="stage" aria-label="Live guidance">
        <section
          className="scene"
          id="guide"
          data-state={ui.guideState}
          data-pict={ui.guidePict}
          style={{ "--turn": ui.dialTurn }}
          aria-label="What the wearer is being told"
        >
          <canvas ref={sceneCanvasRef} id="scene" aria-hidden="true"></canvas>
          <div className="say">
            <span className="state">
              <i></i>
              <span id="guidanceState">{ui.guidanceState}</span>
            </span>
            <div className="say-row">
              <div className="dial" aria-hidden="true">
                <svg className="dial-sym arrow" id="dialArrow"><use href="#i-arrow" /></svg>
                <svg className="dial-sym stop"><use href="#i-stop" /></svg>
                <svg className="dial-sym done"><use href="#i-done" /></svg>
                <svg className="dial-sym wait"><use href="#i-wait" /></svg>
                <svg className="dial-sym idle"><use href="#i-dots" /></svg>
              </div>
              <h1 className="head" id="guideHead" role="status" aria-live="polite">{ui.guideHead}</h1>
            </div>
            <p className="detail" id="guideDetail">{ui.guideDetail}</p>
          </div>
          <div className="heard" id="heard" hidden={!ui.heardVisible}>{ui.heardText}</div>
          <div
            className={`wrist left${wristL.on ? " on" : ""}`}
            id="wristL"
            style={{ "--s": wristL.strength.toFixed(2) }}
          >
            <span className="dot" aria-hidden="true"></span>
            <span className="k">Left</span>
            <span className="w" id="wristLText">{wristL.text}</span>
          </div>
          <div
            className={`wrist right${wristR.on ? " on" : ""}`}
            id="wristR"
            style={{ "--s": wristR.strength.toFixed(2) }}
          >
            <span className="dot" aria-hidden="true"></span>
            <span className="k">Right</span>
            <span className="w" id="wristRText">{wristR.text}</span>
          </div>
          <p className="scene-note" id="sceneNote" aria-hidden="true">{ui.sceneNote}</p>
        </section>

        <aside className="side" aria-label="Readings">
          <section className="card trip" aria-label="The trip">
            <div className="trip-top">
              <span className="k">Going to</span>
              <span className="timer num" id="modeS">{ui.modeS}</span>
            </div>
            <p className="trip-name" id="modeV">{ui.modeV}</p>
            <div className="trip-dist">
              <span className={`v num${ui.distV === "—" ? " none" : ""}`} id="distV">{ui.distV}</span>
              <span className="s" id="distS">{ui.distS}</span>
            </div>
          </section>

          <section className={`card obs${ui.obsAlert ? " alert" : ""}`} id="obsCard" aria-label="Obstacle">
            <i aria-hidden="true"></i>
            <div>
              <span className="k">Obstacle</span>
              <span className="v" id="obsV">{ui.obsV}</span>
            </div>
            <span className="s" id="obsS">{ui.obsS}</span>
          </section>

          <section className="card cam" aria-label="Chest camera">
            <div className={`feed${ui.feedLive ? " live" : ""}`} id="feedBox">
              <video ref={feedVideoRef} id="feedVideo" autoPlay playsInline muted aria-hidden="true"></video>
              <canvas ref={feedCanvasRef} id="feed" width="360" height="640" aria-label="Live chest camera feed"></canvas>
              <div className="feed-empty">
                <svg className="empty-mark" aria-hidden="true"><use href="#mark" /></svg>
                <p>Waiting for the chest camera</p>
                <span>Open the phone link on the chest iPhone.</span>
              </div>
              <span className="live-tag"><i></i>Live</span>
            </div>
            <div className="cam-side">
              <span className="k">Chest camera</span>
              <ul className="key">
                <li style={{ "--c": "var(--stop)" }}>Stop</li>
                <li style={{ "--c": "var(--wait)" }}>Go round</li>
                <li style={{ "--c": "var(--guide)" }}>Target</li>
              </ul>
              <span className="k sub">Wrist signals</span>
              <div className={`buzzlog${buzzLog.length > 0 ? " has" : ""}`} id="buzzLog" aria-live="off">
                {buzzLogText}
              </div>
            </div>
          </section>
        </aside>
      </main>

      <div className="dock" role="toolbar" aria-label="Guidance controls">
        <div className="find">
          <label className="sr-only" htmlFor="findText">Find something</label>
          <input
            id="findText"
            placeholder="Find something…"
            autoComplete="off"
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") findThing(findText);
            }}
          />
          <button id="findGo" className="btn primary" onClick={() => findThing(findText)}>
            Find
          </button>
        </div>
        <div className="chips" id="choices" role="group" aria-label="Go to">
          {dockChoices
            .filter((x) => !x.test)
            .map(({ c, i }) => {
              const active = ui.activeChoiceIdx === i;
              return (
                <button
                  key={c.name}
                  className={active ? "active" : undefined}
                  aria-pressed={active}
                  onClick={() => choose(i + 1)}
                >
                  {c.name}
                </button>
              );
            })}
        </div>
        <button id="stopMode" className="btn stop" onClick={stopGuidance}>
          Stop
        </button>
      </div>

      <section className="below" aria-label="More">
        <section className="card extra ride" id="rideCard" hidden={!ui.rideVisible} aria-label="The ride">
          <p className="ride-now" id="ride">{ui.rideText}</p>
          <ol className="steps" id="rideSteps">
            {["Requested", "Arrived", "Found by the camera", "At the door"].map((label, idx) => (
              <li key={label} className={idx <= ui.rideStepIdx ? "done" : undefined}>
                {label}
              </li>
            ))}
          </ol>
        </section>

        <section className="card extra scan" id="scanCard" hidden={!ui.scanVisible} aria-label="Looking around">
          <div className="ring" id="ring" hidden={!ui.ringVisible}>
            {ui.ringVisible &&
              Array.from({ length: SCAN_STOPS }, (_, i) => {
                const rel = (i * 360) / SCAN_STOPS;
                const cls = `slot${i < ui.ringLooked ? " done" : ""}${ui.ringLive && i === ui.ringCurrent ? " now" : ""}`;
                return (
                  <div
                    key={i}
                    className={cls}
                    style={{
                      left: `calc(50% + ${(Math.sin(rad(rel)) * 38).toFixed(1)}%)`,
                      top: `calc(50% - ${(Math.cos(rad(rel)) * 80).toFixed(0)}px)`,
                    }}
                  />
                );
              })}
            <div className="hub" id="ringHub">{ui.ringHub}</div>
          </div>
          <div className="scan-ai">
            <div className="ai" id="aiMeant" hidden={!ui.aiMeantVisible}>{ui.aiMeantText}</div>
            <div className="ai">
              <b id="aiPick">{ui.aiPick}</b>
              <span id="aiWhy">{ui.aiWhy}</span>
            </div>
          </div>
        </section>

        <details
          className="card"
          data-key="settings"
          id="settings"
          open={openDetails.settings}
          onToggle={(e) => toggleDetails("settings", e.currentTarget.open)}
        >
          <summary>Settings</summary>
          <div className="body">
            <div className="setting">
              <label htmlFor="amp">Buzz strength</label>
              <input id="amp" type="range" min="0.1" max="1" step="0.05" value={amp} onChange={(e) => setAmp(Number(e.target.value))} />
              <span className="num"><span id="ampV">{amp}</span></span>
            </div>
            <div className="setting">
              <label htmlFor="margin">On-target margin</label>
              <input id="margin" type="range" min="5" max="30" value={margin} onChange={(e) => setMargin(Number(e.target.value))} />
              <span className="num">±<span id="marginV">{margin}</span>°</span>
            </div>
            <div className="setting">
              <label htmlFor="arrive">GPS arrival radius</label>
              <input id="arrive" type="range" min="2" max="20" value={arrive} onChange={(e) => setArrive(Number(e.target.value))} />
              <span className="num"><span id="arriveV">{arrive}</span> m</span>
            </div>
            <div className="setting">
              <label htmlFor="stopDist">Stop if something is closer than</label>
              <input id="stopDist" type="range" min="0.4" max="2" step="0.1" value={stopDist} onChange={(e) => setStopDist(Number(e.target.value))} />
              <span className="num"><span id="stopDistV">{stopDist}</span> m</span>
            </div>
            <label className="switchrow">
              <span>Obstacles from depth</span>
              <input type="checkbox" id="depthOn" className="switch" checked={depthOn} onChange={(e) => setDepthOn(e.target.checked)} />
            </label>
            <label className="switchrow">
              <span>Use Gemini</span>
              <input type="checkbox" id="aiOn" className="switch" checked={aiOn} onChange={(e) => toggleAi(e.target.checked)} />
            </label>
            <label className="switchrow">
              <span>Speak for the audience</span>
              <input type="checkbox" id="voiceOn" className="switch" checked={voiceOn} onChange={(e) => toggleVoice(e.target.checked)} />
            </label>
            <label className="switchrow">
              <span>Any car counts as the Waymo</span>
              <input type="checkbox" id="anyCar" className="switch" checked={anyCar} onChange={(e) => setAnyCar(e.target.checked)} />
            </label>
            <label className="switchrow">
              <span>Follow walking routes</span>
              <input type="checkbox" id="routeOn" className="switch" checked={routeOn} onChange={(e) => setRouteOn(e.target.checked)} />
            </label>
          </div>
        </details>

        <details
          className="card"
          data-key="testing"
          id="testing"
          open={openDetails.testing}
          onToggle={(e) => toggleDetails("testing", e.currentTarget.open)}
        >
          <summary>Testing</summary>
          <div className="body">
            <div className="group">
              <span>Buzzes</span>
              <div className="row">
                {[
                  ["left", "Rotate left", true],
                  ["right", "Rotate right", true],
                  ["approach", "Forward", true],
                  ["arrived", "Reached", false],
                ].map(([pattern, label, hold]) => (
                  <button
                    key={pattern}
                    className="btn"
                    data-pattern={pattern}
                    onClick={() => (hold ? repeat(15, 100, () => playPattern(pattern)) : playPattern(pattern))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="group">
              <span>Test places</span>
              <div className="row" id="testPlaces">
                {dockChoices
                  .filter((x) => x.test)
                  .map(({ c, i }) => {
                    const active = ui.activeChoiceIdx === i;
                    return (
                      <button
                        key={c.name}
                        className={`ghost${active ? " active" : ""}`}
                        aria-pressed={active}
                        onClick={() => choose(i + 1)}
                      >
                        {c.name}
                      </button>
                    );
                  })}
              </div>
            </div>
            <div className="group">
              <span>Indoor steering</span>
              <div className="row">
                {[
                  [-90, "90° left"],
                  [45, "45° right"],
                  [90, "90° right"],
                  [180, "Behind"],
                ].map(([turn, label]) => (
                  <button
                    key={turn}
                    className="btn"
                    data-turn={turn}
                    onClick={() => startMode({ kind: "test", name: `test ${label}`, turn }, 0)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </details>

        <details
          className="card"
          data-key="details"
          open={openDetails.details}
          onToggle={(e) => toggleDetails("details", e.currentTarget.open)}
        >
          <summary>Details</summary>
          <div className="body">
            <pre id="info">{ui.infoText}</pre>
          </div>
        </details>

        <p className="foot">
          Paradise · guidance by touch, for people who are blind or DeafBlind ·{" "}
          <a href="/legend" target="_blank" rel="noopener">Buzz legend</a>
        </p>
      </section>
    </>
  );
}
