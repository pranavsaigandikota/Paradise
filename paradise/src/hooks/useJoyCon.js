import { useCallback, useEffect, useRef, useState } from "react";
import { BUTTONS, HI_HZ, HIGH, LO_HZ, LOW, MEANING, SILENT, WHERE } from "../constants/guidance.js";
import { clamp } from "../utils/geo.js";

export function useJoyCon({ ampRef, onChoose }) {
  const joyLRef = useRef(null);
  const joyRRef = useRef(null);
  const attachRef = useRef(null);
  const onChooseRef = useRef(onChoose);
  useEffect(() => {
    onChooseRef.current = onChoose;
  }, [onChoose]);

  const [joyStatus, setJoyStatus] = useState({ L: false, R: false });
  const [connectionHelp, setConnectionHelp] = useState("");
  const [wristL, setWristL] = useState({ on: false, strength: 0, text: "Standing by" });
  const [wristR, setWristR] = useState({ on: false, strength: 0, text: "Standing by" });
  const [buzzLog, setBuzzLog] = useState([]);

  const buzzLogRef = useRef([]);
  const meaningRef = useRef("");
  const pendingRef = useRef(new Set());
  const wristTimersRef = useRef({ L: { off: null, labelOff: null }, R: { off: null, labelOff: null } });
  const pressesRef = useRef({ count: 0, timer: null, down: new Map() });

  const syncJoyStatus = useCallback(() => {
    setJoyStatus({ L: !!joyLRef.current, R: !!joyRRef.current });
  }, []);

  const clearPresses = useCallback(() => {
    clearTimeout(pressesRef.current.timer);
    pressesRef.current.count = 0;
  }, []);

  const rumble = useCallback((jc, amp, hz = [LO_HZ, HI_HZ]) => {
    jc?.rumble(hz[0], hz[1], amp).catch(() => {});
  }, []);

  const buzz = useCallback(
    (side, strength, ms, hz) => {
      const jc = side === "L" ? joyLRef.current : joyRRef.current;
      const amp = Number(ampRef.current ?? 0.7);
      rumble(jc, clamp(strength * amp, 0, 1), hz);
      const idle = "Standing by";
      const sNorm = clamp(strength, 0, 1);
      const text = meaningRef.current || idle;
      const setWrist = side === "L" ? setWristL : setWristR;
      setWrist({ on: true, strength: sNorm, text });

      const timers = wristTimersRef.current[side];
      clearTimeout(timers.off);
      clearTimeout(timers.labelOff);
      timers.off = setTimeout(() => {
        rumble(jc, 0);
        setWrist((prev) => ({ ...prev, on: false }));
      }, ms);
      timers.labelOff = setTimeout(() => {
        setWrist((prev) => ({ ...prev, text: idle }));
      }, ms + 700);
    },
    [ampRef, rumble]
  );

  const both = useCallback(
    (strength, ms, hz) => {
      buzz("L", strength, ms, hz);
      buzz("R", strength, ms, hz);
    },
    [buzz]
  );

  const quiet = useCallback(
    (side) => {
      const timers = wristTimersRef.current[side];
      clearTimeout(timers.off);
      rumble(side === "L" ? joyLRef.current : joyRRef.current, 0);
      const setWrist = side === "L" ? setWristL : setWristR;
      setWrist((prev) => ({ ...prev, on: false }));
    },
    [rumble]
  );

  const later = useCallback((fn, ms) => {
    const id = setTimeout(() => {
      pendingRef.current.delete(id);
      fn();
    }, ms);
    pendingRef.current.add(id);
  }, []);

  const repeat = useCallback(
    (n, gap, fn) => {
      const m = meaningRef.current;
      for (let i = 0; i < n; i++) {
        later(() => {
          meaningRef.current = m;
          fn();
        }, i * gap);
      }
    },
    [later]
  );

  const silenceWrists = useCallback(() => {
    pendingRef.current.forEach(clearTimeout);
    pendingRef.current.clear();
    for (const [side, jc, setWrist] of [
      ["L", joyLRef.current, setWristL],
      ["R", joyRRef.current, setWristR],
    ]) {
      const timers = wristTimersRef.current[side];
      clearTimeout(timers.off);
      clearTimeout(timers.labelOff);
      rumble(jc, 0);
      setWrist({ on: false, strength: 0, text: "Standing by" });
    }
  }, [rumble]);

  const rawPatternsRef = useRef(null);
  if (!rawPatternsRef.current) {
    rawPatternsRef.current = {
      left: () => { quiet("R"); buzz("L", 1, 200); },
      right: () => { quiet("L"); buzz("R", 1, 200); },
      approach: () => both(0.8, 200),
      arrived: () => repeat(2, 400, () => both(1, 200)),
      obstacle: () => repeat(3, 180, () => both(1, 100)),
      search: () => {
        const m = meaningRef.current;
        [["L", 0], ["R", 450], ["L", 900]].forEach(([s, t]) =>
          later(() => {
            meaningRef.current = m;
            buzz(s, 0.6, 200);
          }, t)
        );
      },
      connected: () => repeat(2, 180, () => both(1, 80)),
      echo: (n) => repeat(n, 300, () => both(0.8, 120)),
      reachLeft: (s = 1) => buzz("L", s, 100),
      reachRight: (s = 1) => buzz("R", s, 100),
      reachUp: (s = 1) => both(s, 100, HIGH),
      reachDown: (s = 1) => both(s, 100, LOW),
      reachForward: (s = 0.4) => both(s, 60),
      reachOut: () => both(0.6, 250),
      touch: () => repeat(3, 110, () => both(1, 60, HIGH)),
      listening: () => repeat(2, 120, () => both(0.6, 60)),
      stopped: () => repeat(2, 600, () => both(1, 400)),
    };
  }

  const playPattern = useCallback((k, ...args) => {
    if (SILENT.includes(k) || !Object.hasOwn(rawPatternsRef.current, k)) return;
    const m = typeof MEANING[k] === "function" ? MEANING[k](...args) : MEANING[k];
    meaningRef.current = m;
    const text = `${WHERE[k] || "L+R"} · ${m}`;
    const now = performance.now();
    const list = buzzLogRef.current;
    const last = list[0];
    if (last?.text === text && now - last.at < 2500) {
      last.n += 1;
      last.at = now;
    } else {
      list.unshift({ text, n: 1, at: now });
      if (list.length > 4) list.length = 4;
    }
    setBuzzLog([...list]);
    rawPatternsRef.current[k](...args);
  }, []);

  const connect = useCallback(async () => {
    if (!navigator.hid) {
      setConnectionHelp("Joy-Con connection needs Chrome or Edge on a computer. You can still preview wrist signals here.");
      return;
    }
    try {
      const [device] = await navigator.hid.requestDevice({
        filters: [0x2006, 0x2007].map((productId) => ({ vendorId: 0x057e, productId })),
      });
      if (!device) return;
      setConnectionHelp((await attachRef.current?.(device)) ? "" : "Could not connect to this Joy-Con. Try reconnecting it in Bluetooth settings.");
    } catch {
      setConnectionHelp("No Joy-Con connected. Pair it in Bluetooth settings, then try again.");
    }
  }, []);

  useEffect(() => {
    const hid = navigator.hid;
    if (!hid) return;
    const library = import("joy-con-webhid");
    const devices = new Map();
    let active = true;

    const onButtons = (jc, side, status) => {
      if (!status) return;
      const pressed = BUTTONS[side].some((k) => status[k] === true);
      const was = pressesRef.current.down.get(jc) || false;
      pressesRef.current.down.set(jc, pressed);
      if (!pressed || was) return;
      pressesRef.current.count += 1;
      clearTimeout(pressesRef.current.timer);
      pressesRef.current.timer = setTimeout(() => {
        const count = pressesRef.current.count;
        pressesRef.current.count = 0;
        onChooseRef.current?.(count);
      }, 1500);
    };

    const attach = (device, connected) => {
      const side = device.vendorId === 0x057e && ({ 0x2006: "L", 0x2007: "R" })[device.productId];
      if (!active || !side) return;
      if (devices.has(device)) return devices.get(device).ready;
      const entry = {};
      devices.set(device, entry);
      entry.ready = (async () => {
        const { JoyConLeft, JoyConRight, connectedJoyCons } = await library;
        const stillHere = () => active && devices.get(device) === entry;
        if (!stillHere()) return false;
        const existing = connected || [...connectedJoyCons.values()].find((jc) => jc.device === device);
        const jc = existing || new (side === "L" ? JoyConLeft : JoyConRight)(device);
        if (!existing) {
          await jc.open();
          await jc.enableUSBHIDJoystickReport();
          await jc.enableStandardFullMode();
          await jc.enableIMUMode();
        }
        await jc.enableVibration();
        if (!stillHere()) return false;
        const listener = ({ detail }) => onButtons(jc, side, detail.buttonStatus);
        jc.addEventListener("hidinput", listener);
        entry.detach = () => {
          jc.removeEventListener("hidinput", listener);
          pressesRef.current.down.delete(jc);
        };
        (side === "L" ? joyLRef : joyRRef).current = jc;
        syncJoyStatus();
        return true;
      })().catch((err) => {
        if (devices.get(device) === entry) devices.delete(device);
        console.warn(`Joy-Con ${side}: couldn't connect`, err);
        return false;
      });
      return entry.ready;
    };
    attachRef.current = attach;
    // The library's initial discovery listens for DOMContentLoaded, which has
    // already fired when React loads this page. Restore granted devices here.
    library.then(() => hid.getDevices()).then((granted) => {
      for (const device of granted) attach(device);
    }).catch(() => {});
    const poll = setInterval(async () => {
      const { connectedJoyCons } = await library.catch(() => ({}));
      for (const jc of connectedJoyCons?.values() || []) attach(jc.device, jc);
    }, 1000);

    const onDisconnect = ({ device }) => {
      devices.get(device)?.detach?.();
      devices.delete(device);
      if (joyLRef.current?.device === device) joyLRef.current = null;
      if (joyRRef.current?.device === device) joyRRef.current = null;
      clearPresses();
      syncJoyStatus();
    };
    hid.addEventListener("disconnect", onDisconnect);

    return () => {
      active = false;
      attachRef.current = null;
      clearInterval(poll);
      hid.removeEventListener("disconnect", onDisconnect);
      silenceWrists();
      clearPresses();
      for (const entry of devices.values()) entry.detach?.();
      devices.clear();
      joyLRef.current = null;
      joyRRef.current = null;
    };
  }, [clearPresses, silenceWrists, syncJoyStatus]);

  return {
    joyLRef,
    joyRRef,
    joyStatus,
    connectionHelp,
    wristL,
    wristR,
    buzzLog,
    connect,
    playPattern,
    repeat,
    silenceWrists,
    clearPresses,
  };
}
