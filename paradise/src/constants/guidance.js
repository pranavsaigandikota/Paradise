export const PLACES = [
  { name: "test north", north: 30 },
  { name: "test east", east: 40 },
];

export const DECLINATION = -6.8;

export const LO_HZ = 160;
export const HI_HZ = 320;
export const HIGH = [320, 900];
export const LOW = [80, 160];

export const SILENT = [
  "obstacle",
  "search",
  "connected",
  "echo",
  "reachLeft",
  "reachRight",
  "reachUp",
  "reachDown",
  "reachForward",
  "reachOut",
  "touch",
  "listening",
  "stopped",
];

export const MEANING = {
  left: "rotate left",
  right: "rotate right",
  approach: "forward",
  arrived: "reached",
  obstacle: "STOP",
  search: (why) => why || "searching",
  connected: "found it",
  echo: (n) => `got it (${n} pulse${n > 1 ? "s" : ""})`,
  reachLeft: "hand left",
  reachRight: "hand right",
  reachUp: "hand up (high buzz)",
  reachDown: "hand down (low buzz)",
  reachForward: "hand forward",
  reachOut: "reach out",
  touch: "touching",
  listening: (why) => why || "heard you: listening",
  stopped: "stopped",
};

export const WHERE = {
  left: "L",
  right: "R",
  reachLeft: "L",
  reachRight: "R",
  search: "L, R, L",
};

export const BUTTONS = {
  L: ["up", "down", "left", "right", "l", "zl", "minus", "capture", "leftStick"],
  R: ["a", "b", "x", "y", "r", "zr", "plus", "home", "rightStick"],
};

export const THINGS = [
  [["water bottle", "bottle", "water"], "bottle"],
  [["mug", "cup", "coffee"], "cup"],
  [["phone", "iphone", "cell phone", "mobile", "fone"], "cell phone"],
  [["backpack", "book bag", "bag"], "backpack"],
  [["purse", "handbag"], "handbag"],
  [["laptop", "computer"], "laptop"],
  [["book"], "book"],
  [["remote", "remote control"], "remote"],
  [["keyboard"], "keyboard"],
  [["mouse"], "mouse"],
  [["scissors"], "scissors"],
  [["clock"], "clock"],
  [["vase"], "vase"],
  [["umbrella"], "umbrella"],
  [["suitcase", "luggage"], "suitcase"],
  [["glass", "wine glass"], "wine glass"],
  [["bowl"], "bowl"],
  [["banana"], "banana"],
  [["apple"], "apple"],
  [["orange"], "orange"],
  [["ball"], "sports ball"],
  [["plant"], "potted plant"],
  [["chair", "seat"], "chair"],
  [["couch", "sofa"], "couch"],
  [["bed"], "bed"],
  [["table", "dining table", "desk"], "dining table"],
  [["bench"], "bench"],
  [["tv", "television", "monitor", "screen"], "tv"],
  [["fridge", "refrigerator"], "refrigerator"],
  [["microwave"], "microwave"],
  [["oven", "stove"], "oven"],
  [["toaster"], "toaster"],
  [["sink"], "sink"],
  [["toilet"], "toilet"],
  [["bike", "bicycle"], "bicycle"],
  [["dog"], "dog"],
  [["cat"], "cat"],
  [["person", "someone", "friend"], "person"],
];

export const COCO = [
  "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
  "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear",
  "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball",
  "kite", "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
  "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza",
  "donut", "cake", "chair", "couch", "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote",
  "keyboard", "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors",
  "teddy bear", "hair drier", "toothbrush",
];

export const REGION_LEFT_MAX = 0.35;
export const REGION_RIGHT_MIN = 0.65;
export const NEAR_RATIO_MIN = 0.85;
export const FAR_RATIO_MAX = 0.35;

export const NEAR_APPARENT = {
  "cell phone": 0.12, remote: 0.12, mouse: 0.10, scissors: 0.10, cup: 0.18, bottle: 0.18, clock: 0.18, vase: 0.18, book: 0.22,
  keyboard: 0.40, laptop: 0.40, microwave: 0.40, sink: 0.40, toilet: 0.40, chair: 0.40,
  oven: 0.50, "dining table": 0.50, tv: 0.55, couch: 0.60, bed: 0.60, refrigerator: 0.60,
  person: 0.9, bicycle: 0.6, backpack: 0.3, handbag: 0.25, suitcase: 0.4, umbrella: 0.3, bench: 0.5, "potted plant": 0.3,
  dog: 0.4, cat: 0.3, "wine glass": 0.18, bowl: 0.2, banana: 0.12, apple: 0.1, orange: 0.1, "sports ball": 0.15, toaster: 0.3,
};
export const DEFAULT_NEAR_APPARENT = 0.22;

export const SIZE_M = {
  bottle: 0.22, cup: 0.1, "cell phone": 0.15, backpack: 0.45, handbag: 0.3, laptop: 0.33, book: 0.24, remote: 0.18,
  keyboard: 0.44, mouse: 0.1, scissors: 0.18, clock: 0.3, vase: 0.25, umbrella: 0.9, suitcase: 0.6, "wine glass": 0.2,
  bowl: 0.15, banana: 0.2, apple: 0.08, orange: 0.08, "sports ball": 0.22, "potted plant": 0.5, chair: 0.9, couch: 0.9,
  bed: 2.0, "dining table": 1.2, bench: 1.2, tv: 0.9, refrigerator: 1.7, microwave: 0.5, oven: 0.7, toaster: 0.3,
  sink: 0.6, toilet: 0.7, bicycle: 1.7, dog: 0.6, cat: 0.45, person: 1.7,
};
export const DEFAULT_SIZE_M = 0.3;
export const REGION_WORDS = { left: "to your left", center: "straight ahead", right: "to your right" };

export const VEHICLES = ["car", "truck", "bus"];
export const WAYMO_SURE = 0.9;
export const BEACON_CAR_RANGE = 15;
export const HANDLE_RANGE = 4;
export const HANDLE_WIDTH = 0.25;
export const WAYMO_NEAR = 25;
export const WAYMO_FAR = 35;

export const SEEK = { WINDOW: 5, MIN_HITS: 3, CONF: 0.35, STREAK: 2, EVERY: 100, MEMORY: 8000, TIMEOUT: 60000 };
export const SCAN_STOPS = 10;
export const SCAN_LINED = 10;
export const LOOK = 1200;
export const ARRIVE = { ASK_M: 0.8, LOCAL_M: 0.55, OFF_BOTTOM_M: 1.5, STEP: 1200, WAIT: 8000, MAX: 12 };
export const OBSTACLE_HOLD = 1200;
export const AVOID_AT = 2.5;
export const SHOULDERS = 0.5;

export const ROUTER = "https://routing.openstreetmap.de/routed-foot/route/v1/driving/";
export const ROUTE_AHEAD = 12;
export const ROUTE_CORNER = 35;
export const ROUTE_NEAR = 6;
export const ROUTE_OFF = 30;
export const ROUTE_EVERY = 15000;

export const PULSES = {
  left: () => [["L", 0, 200, 1]],
  right: () => [["R", 0, 200, 1]],
  approach: () => [["LR", 0, 200, 0.8]],
  arrived: () => [0, 400].map((t) => ["LR", t, 200, 1]),
  obstacle: () => [0, 180, 360].map((t) => ["LR", t, 100, 1]),
  search: () => [["L", 0, 200, 0.6], ["R", 450, 200, 0.6], ["L", 900, 200, 0.6]],
  connected: () => [0, 180].map((t) => ["LR", t, 80, 1]),
  echo: (n = 3) => Array.from({ length: n }, (_, i) => ["LR", i * 300, 120, 0.8]),
  reachLeft: (s = 1) => [["L", 0, 100, s]],
  reachRight: (s = 1) => [["R", 0, 100, s]],
  reachUp: (s = 1) => [["LR", 0, 100, s, "high"]],
  reachDown: (s = 1) => [["LR", 0, 100, s, "low"]],
  reachForward: (s = 0.4) => [["LR", 0, 60, s]],
  reachOut: () => [["LR", 0, 250, 0.6]],
  touch: () => [0, 110, 220].map((t) => ["LR", t, 60, 1, "high"]),
  listening: () => [0, 120].map((t) => ["LR", t, 60, 0.6]),
  stopped: () => [0, 600].map((t) => ["LR", t, 400, 1]),
};

const every = (ms, n, pattern, args) => Array.from({ length: n }, (_, i) => [i * ms, pattern, args?.(i)]);

export const LEGEND = [
  ["The three signals", [
    { name: "Rotate left", icon: "arrowLeft", where: "Left wrist · held on", seq: every(100, 16, "left"),
      what: "Turn on the spot to your left for as long as it's on. When it stops, you're facing it." },
    { name: "Rotate right", icon: "arrowRight", where: "Right wrist · held on", seq: every(100, 16, "right"),
      what: "Turn on the spot to your right for as long as it's on." },
    { name: "Forward", icon: "walk", where: "Both wrists · held on", seq: every(100, 16, "approach"),
      what: "You're facing it: walk forward for as long as both wrists stay on. When the hold stops, stop." },
    { name: "Reached", icon: "pin", where: "Both wrists · a double buzz", seq: [[0, "arrived"]],
      what: "You're there: the bottle (or whatever you asked for) is within reach. Then quiet: done." },
  ]],
];
