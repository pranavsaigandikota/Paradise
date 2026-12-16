import { useCallback, useEffect, useRef, useState } from "react";
import { LEGEND, PULSES } from "../constants/guidance.js";
import { useTheme } from "../hooks/useTheme.js";
import "../styles/legend.css";

const SPAN = 1800;
const X0 = 16;
const X1 = 248;
const LANES = { L: 6, R: 26 };
const LANE_H = 12;
const xOf = (t) => X0 + (Math.min(t, SPAN) / SPAN) * (X1 - X0);

function pulsesOf(item) {
  return item.seq.flatMap(([t0, pattern, args]) =>
    PULSES[pattern](...(args || [])).map(([side, t, ms, s, pitch]) => ({
      side,
      t: t0 + t,
      ms,
      s,
      pitch,
    }))
  );
}

function LegendIcon({ name }) {
  switch (name) {
    case "arrowLeft":
      return <path d="M19 12H5m6-7-7 7 7 7" />;
    case "arrowRight":
      return <path d="M5 12h14m-6-7 6 7-6 7" />;
    case "walk":
      return (
        <>
          <circle cx="13" cy="4.5" r="1.8" />
          <path d="M9 21l1.6-5.6L9 13l1.5-3.5 3-1.4 2.7 2.6-1 4.6 2.6 5.2" />
          <path d="M6.5 21l2-4" />
        </>
      );
    case "pin":
      return (
        <>
          <path d="M12 21s7-6.4 7-11.3A7 7 0 0 0 5 9.7C5 14.6 12 21 12 21z" />
          <circle cx="12" cy="9.6" r="2.4" />
        </>
      );
    default:
      return null;
  }
}

export default function LegendPage() {
  const [theme, toggleTheme] = useTheme();
  const [playingName, setPlayingName] = useState(null);
  const [nowText, setNowText] = useState("");
  const [tileL, setTileL] = useState({ on: false, bg: "", text: "left wrist" });
  const [tileR, setTileR] = useState({ on: false, bg: "", text: "right wrist" });
  const [wristsPill, setWristsPill] = useState({ text: "On screen only", state: "" });

  const linkRef = useRef(null);
  const laptopRef = useRef({ at: -Infinity, idle: false, joyL: false, joyR: false });
  const timersRef = useRef([]);
  const tileOffRef = useRef({ L: null, R: null });
  const playingNameRef = useRef(null);
  const headRefs = useRef({});

  useEffect(() => {
    document.title = "Paradise · Buzz legend";
  }, []);

  useEffect(() => {
    const link = "BroadcastChannel" in window ? new BroadcastChannel("paradise-legend") : null;
    linkRef.current = link;
    if (link) {
      link.onmessage = ({ data }) => {
        if (data?.type === "here") laptopRef.current = { ...data, at: performance.now() };
      };
      link.postMessage({ type: "hello" });
    }
    const timer = setInterval(() => {
      link?.postMessage({ type: "hello" });
      const laptop = laptopRef.current;
      const open = performance.now() - laptop.at < 3500;
      const [text, state] = !open
        ? ["On screen only", ""]
        : !(laptop.joyL || laptop.joyR)
        ? ["No Joy-Cons connected", "warn"]
        : !laptop.idle
        ? ["Guiding: stop it to feel buzzes", "warn"]
        : [`Wrists ready${laptop.joyL && laptop.joyR ? "" : ` (${laptop.joyL ? "left" : "right"} only)`}`, "ok"];
      setWristsPill({ text, state });
    }, 1500);
    return () => {
      clearInterval(timer);
      link?.close();
    };
  }, []);

  useEffect(() => {
    return () => {
      timersRef.current.forEach(clearTimeout);
      clearTimeout(tileOffRef.current.L);
      clearTimeout(tileOffRef.current.R);
    };
  }, []);

  const light = useCallback((side, ms, s, pitch) => {
    const idle = side === "L" ? "left wrist" : "right wrist";
    const setter = side === "L" ? setTileL : setTileR;
    setter({
      on: true,
      bg: `color-mix(in srgb, var(--buzz) ${Math.round(35 + 65 * s)}%, var(--card))`,
      text: pitch ? `${pitch} buzz` : idle,
    });
    clearTimeout(tileOffRef.current[side]);
    tileOffRef.current[side] = setTimeout(() => {
      setter({ on: false, bg: "", text: idle });
    }, ms);
  }, []);

  const play = useCallback(
    (item) => {
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
      playingNameRef.current = item.name;
      setPlayingName(item.name);
      setNowText(`${item.name} · ${item.where}`);

      const pulses = pulsesOf(item);
      for (const p of pulses) {
        for (const side of p.side === "LR" ? ["L", "R"] : [p.side]) {
          timersRef.current.push(setTimeout(() => light(side, p.ms, p.s, p.pitch), p.t));
        }
      }

      const laptop = laptopRef.current;
      const wristsReady = performance.now() - laptop.at < 3500 && laptop.idle && (laptop.joyL || laptop.joyR);
      if (wristsReady && linkRef.current) {
        for (const [t, pattern, args] of item.seq) {
          timersRef.current.push(
            setTimeout(() => linkRef.current?.postMessage({ type: "play", pattern, args: args || [] }), t)
          );
        }
      }

      const end = Math.max(...pulses.map((p) => p.t + p.ms));
      timersRef.current.push(
        setTimeout(() => {
          playingNameRef.current = null;
          setPlayingName(null);
          setNowText("");
        }, end + 600)
      );

      const head = headRefs.current[item.name];
      const t0 = performance.now();
      const step = () => {
        const t = performance.now() - t0;
        if (!head) return;
        if (playingNameRef.current !== item.name || t > Math.min(end + 200, SPAN)) {
          head.style.opacity = "0";
          return;
        }
        const x = String(xOf(t));
        head.setAttribute("x1", x);
        head.setAttribute("x2", x);
        head.style.opacity = "1";
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    [light]
  );

  return (
    <div className="legend-page">
      <header className="masthead measure">
        <a className="brand" href="/" target="_blank" rel="noopener" aria-label="Paradise, the laptop page">
          <span className="brand-word">PAR<em>A</em>DISE</span>
        </a>
        <span className="tagline">Buzz legend</span>
        <div className="masthead-right">
          <span
            className={`pill ${wristsPill.state}`}
            id="wrists"
            title="Open the laptop page in this browser (and stop any mode) to feel each buzz on the Joy-Cons"
          >
            {wristsPill.text}
          </span>
          <span className="sep" aria-hidden="true"></span>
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

      <main>
        <section className="opening measure" aria-labelledby="statement">
          <h1 id="statement">Every buzz, and what it means</h1>
          <p className="lede">
            Three signals: the <strong>left</strong> or <strong>right</strong> Joy-Con held on means rotate that way,{" "}
            <strong>both held on</strong> means go forward, and a <strong>double buzz</strong> means you&apos;ve reached it.
          </p>
          <div className="brief">
            <div className="intro">
              <p>
                Press play on any buzz to watch its rhythm on the two wrists pinned below. With the laptop page open in
                this browser and no mode running, you feel it on the Joy-Cons too.
              </p>
            </div>
            <aside className="key card" aria-label="How to read a strip">
              <span className="label">Reading a strip</span>
              <dl>
                <dt>L</dt><dd><b>Upper lane</b>the left wrist</dd>
                <dt>R</dt><dd><b>Lower lane</b>the right wrist</dd>
                <dt><span className="swatch high"><i></i></span></dt><dd><b>High</b> buzz</dd>
                <dt><span className="swatch low"><i></i></span></dt><dd><b>Low</b> buzz</dd>
                <dt><span className="swatch soft"><i></i><i></i></span></dt><dd><b>Fainter</b> is softer</dd>
              </dl>
              <p className="foot">Each strip is 1.8 seconds, read left to right.</p>
            </aside>
          </div>
        </section>

        <div className="preview" aria-label="The two wrists">
          <div className="measure">
            <div className={`wrist left${tileL.on ? " on" : ""}`} id="tileL" style={tileL.bg ? { background: tileL.bg } : undefined}>
              <span className="wrist-dot" aria-hidden="true"></span>
              <span className="label" id="tileLText">{tileL.text}</span>
            </div>
            <div className="now" id="now" aria-live="polite">{nowText}</div>
            <div className={`wrist right${tileR.on ? " on" : ""}`} id="tileR" style={tileR.bg ? { background: tileR.bg } : undefined}>
              <span className="wrist-dot" aria-hidden="true"></span>
              <span className="label" id="tileRText">{tileR.text}</span>
            </div>
          </div>
        </div>

        <div id="groups" className="measure">
          {LEGEND.map(([title, items]) => (
            <section className="group" key={title}>
              <h2>{title}</h2>
              <div className="stack">
                {items.map((item) => {
                  const pulses = pulsesOf(item);
                  const isPlaying = playingName === item.name;
                  return (
                    <div className={`item card${isPlaying ? " playing" : ""}`} key={item.name}>
                      <div className="glyph">
                        <svg viewBox="0 0 24 24"><LegendIcon name={item.icon} /></svg>
                      </div>
                      <div className="meta-text">
                        <h3>{item.name}</h3>
                        <div className="where">{item.where}</div>
                        <p>{item.what}</p>
                      </div>
                      <svg viewBox="0 0 250 44" role="img" aria-label={`${item.name}: ${item.where}`}>
                        {Object.entries(LANES).map(([lane, y]) => (
                          <g key={lane}>
                            <text className="lane" x="0" y={y + 9}>{lane}</text>
                            <rect className="track" x={X0} y={y} width={X1 - X0} height={LANE_H} rx="6" />
                          </g>
                        ))}
                        {pulses.map((p, idx) => {
                          if (p.t >= SPAN) return null;
                          const w = Math.max(2.5, xOf(p.t + p.ms) - xOf(p.t));
                          const sides = p.side === "LR" ? ["L", "R"] : [p.side];
                          return sides.map((lane) => (
                            <rect
                              key={`${idx}-${lane}`}
                              className={`pulse ${p.pitch || ""}`}
                              x={xOf(p.t).toFixed(1)}
                              y={LANES[lane]}
                              width={w.toFixed(1)}
                              height={LANE_H}
                              rx="6"
                              opacity={(0.3 + 0.7 * p.s).toFixed(2)}
                            />
                          ));
                        })}
                        {[0, 600, 1200, 1800].map((t) => (
                          <text
                            key={t}
                            className="tick"
                            x={xOf(t)}
                            y="41"
                            textAnchor={t ? (t === SPAN ? "end" : "middle") : "start"}
                          >
                            {t / 1000} s
                          </text>
                        ))}
                        <line
                          ref={(el) => {
                            headRefs.current[item.name] = el;
                          }}
                          className="head"
                          x1={X0}
                          x2={X0}
                          y1="2"
                          y2="34"
                        />
                      </svg>
                      <button className="play" aria-label={`Play ${item.name}`} onClick={() => play(item)}>
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M3 1.8v12.4c0 .7.8 1.1 1.4.7l9.6-6.2c.5-.3.5-1.1 0-1.4L4.4 1.1C3.8.7 3 1.1 3 1.8z" />
                        </svg>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <section className="notes measure" aria-labelledby="notesTitle">
          <h2 id="notesTitle">Understanding the signals</h2>
          <ul>
            <li><strong>Quiet</strong> means don&apos;t walk: stand still. That&apos;s while it looks for the thing, when something is in the way, and after <em>Reached</em>.</li>
            <li><strong>Looking round</strong> (the thing isn&apos;t in view): rotate pulses turn you round the room a step at a time, with a quiet stop at each while the camera looks.</li>
            <li>If the thing drops out of view, the rotate buzz turns you back to where it was.</li>
            <li><strong>Close to it</strong>, it goes quiet for a moment while the AI checks a photo: then either <em>Reached</em>, or a short forward buzz (one more step) and it checks again.</li>
            <li>How strong every buzz is follows <em>Buzz strength</em> in the laptop page&apos;s settings.</li>
          </ul>
        </section>
      </main>

      <footer className="colophon measure">
        <span>Guidance by touch, for people who are blind or DeafBlind.</span>
        <a href="/" target="_blank" rel="noopener">The laptop page</a>
      </footer>
    </div>
  );
}
