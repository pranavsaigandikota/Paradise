import { THINGS, COCO } from "../constants/guidance.js";

export const WAKE_WORD = "(?:paradise|paradis|para[ -]?dice|pair[ -](?:of|a)[ -]dice|parodies)";
export const FILLER = "(?:so|um|uh|okay|ok|hey|hi|and|well)";
export const WAKE = new RegExp(`^(?:${FILLER}[\\s-]+){0,2}${WAKE_WORD}(?=[\\s-]|$)[\\s-]*`);
export const WAKE_ANYWHERE = new RegExp(`(?:^|[\\s-])${WAKE_WORD}(?=[\\s-]|$)`, "g");
export const ARMED_FOR = 8000;

export const POLITE = /^(?:please|hey|hi|ok|okay|can you|could you|would you|will you)\s+/;
export const STOP = /(?:^|[\s-])(?:stop|stops|stopped|stopping|cancel|halt|quit|pause|wait|enough|never ?mind|that'?s it|forget it)(?=[\s-]|$)/;
export const REPEAT = /^(?:repeat(?: that| it)?|again|say (?:that|it) again|what was that|come again)(?:\s+please)?$/;
export const VERB = /^(?:(?:take|bring|get) me to|take me|lead me to|show me|go to|guide me to|walk me to|navigate to|help me find|look for|find|grab|fetch|bring me|bring|get|where's|wheres|where is|where are|where did i put)\s+/;
export const NOT_A_THING = /^(?:it|that|this|there|here|them|home|going|started|ready|back|in|on|off|out|up|over|away|lost)\b/;
export const VAGUE = /^(?:something|anything|somewhere|anywhere|some ?place|place|thing|stuff)\b/;
export const IGNORED = "ignored (no wake word)";
export const COMMAND_WAIT = 5000;

export const words = (text) =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^a-z0-9' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function cleanThing(text) {
  let t = words(text);
  let prev;
  do {
    prev = t;
    t = t
      .replace(/^(?:me|us|the|a|an|my|our|your|some)\s+/, "")
      .replace(/\s+(?:please|for me|for us|now|thanks|thank you)$/, "")
      .trim();
  } while (t !== prev);
  return t;
}

export function thingFields(what) {
  let best = null;
  for (const [ws, coco] of THINGS) {
    for (const w of ws) {
      if (new RegExp(`\\b${w}\\b`).test(what) && (!best || w.length > best.w.length)) {
        best = { w, coco };
      }
    }
  }
  best ??= COCO.filter((c) => new RegExp(`\\b${c}\\b`).test(what))
    .map((c) => ({ w: c, coco: c }))
    .sort((a, b) => b.w.length - a.w.length)[0];
  return { name: `find "${what}"`, what, prompt: what, coco: best?.coco ?? null };
}

export function wakeWord(text) {
  const t = words(text);
  const m = t.match(WAKE);
  return m ? t.slice(m[0].length).trim() : null;
}

export function afterLastWake(text) {
  const t = words(text);
  let end = -1;
  for (const m of t.matchAll(WAKE_ANYWHERE)) end = m.index + m[0].length;
  return end < 0 ? null : t.slice(end).trim();
}

export const unwake = (text) =>
  text
    .replace(new RegExp(`^[^a-z]*(?:${FILLER}[^a-z]+){0,2}${WAKE_WORD}(?![a-z])[^a-z0-9]*`, "i"), "")
    .replace(/[\s.!?,]+$/, "");

export const plain = (t) => {
  let prev;
  do {
    prev = t;
    t = t.replace(POLITE, "");
  } while (t !== prev);
  return t;
};
