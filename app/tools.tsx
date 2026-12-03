"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";

/**
 * Screen-as-caliper tools. The display itself is the ruler: PhoneRoll already
 * knows how many CSS pixels make a millimeter (rulerScale), so two draggable
 * lines on the glass measure anything laid on (or held just above) the screen.
 */

export type ScaleSource = "tape" | "card";
type ToolId = "home" | "card" | "ring" | "wrist" | "bolt" | "drill" | "wire" | "identify";

/** ISO/IEC 7810 ID-1 card (credit cards, driver's licenses): 85.60 × 53.98 mm. */
export const CARD_SHORT_MM = 53.98;
const FINE_STEP_MM = 0.05;
/** Fingers flatten a little when resting on glass, so their top-down widths read wide. */
const SQUISH_FACTOR = 0.97;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/* ------------------------------------------------------------------ */
/* Math                                                               */
/* ------------------------------------------------------------------ */

/**
 * Cauchy's formula: the perimeter of any convex shape equals π times its mean
 * width. Widths taken at evenly spaced angles over 180° average to that mean.
 */
export const cauchyPerimeter = (widths: number[]) => widths.length ? Math.PI * widths.reduce((sum, width) => sum + width, 0) / widths.length : 0;

const mmText = (mm: number, digits = 1) => `${mm.toFixed(digits)} mm`;
const inchDecimal = (mm: number, digits = 3) => `${(mm / 25.4).toFixed(digits)}″`;
const gcd = (a: number, b: number): number => b === 0 ? Math.abs(a) : gcd(b, a % b);
/** Nearest fraction of an inch with the given denominator, e.g. 5/16″ or 1 1/4″. */
const inchFraction = (inches: number, denominator: number) => {
  const units = Math.round(inches * denominator);
  const whole = Math.floor(units / denominator);
  const rest = units % denominator;
  if (!rest) return `${whole}″`;
  const divisor = gcd(rest, denominator);
  const fraction = `${rest / divisor}/${denominator / divisor}`;
  return whole ? `${whole} ${fraction}″` : `${fraction}″`;
};
const signedDelta = (mm: number) => `${mm >= 0 ? "+" : "−"}${Math.abs(mm).toFixed(2)} mm`;

/* Ring sizes ------------------------------------------------------- */
/** US/Canada: inner diameter = 11.63 mm + 0.8128 mm per size (size 7 ≈ 54.4 mm around). */
const usRingSize = (circumference: number) => (circumference / Math.PI - 11.63) / 0.8128;
const quarterText = (value: number) => {
  const quarters = Math.round(value * 4);
  const whole = Math.floor(quarters / 4);
  const fraction = ["", "¼", "½", "¾"][quarters % 4];
  return `${whole}${fraction}`;
};
export const usRingLabel = (circumference: number) => {
  const size = usRingSize(circumference);
  return size < 0 || size > 16 ? "—" : quarterText(size);
};
const UK_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** UK/Australia: letter A ≈ 37.8 mm around, about 1.28 mm per letter, half sizes between. */
export const ukRingLabel = (circumference: number) => {
  const index = Math.round(((circumference - 37.8) / 1.2775) * 2) / 2;
  if (index < 0) return "—";
  if (index > 25.5) return `Z+${Math.round(index - 25)}`;
  const whole = Math.floor(index);
  return `${UK_LETTERS[whole]}${index > whole ? "½" : ""}`;
};
/** EU / ISO 8653: the inner circumference in millimeters. */
export const euRingLabel = (circumference: number) => String(Math.round(circumference));

/* Bolts and threads ------------------------------------------------- */
type Pitch = { label: string; pitchMm: number };
type BoltSize = { name: string; mm: number; system: "metric" | "sae"; pitches: Pitch[] };
const metricBolt = (d: number, coarse: number, fine: number[] = []): BoltSize => ({
  name: `M${d}`,
  mm: d,
  system: "metric",
  pitches: [{ label: `M${d} × ${coarse} coarse`, pitchMm: coarse }, ...fine.map((pitch) => ({ label: `M${d} × ${pitch} fine`, pitchMm: pitch }))],
});
const saeBolt = (name: string, inches: number, unc: number, unf: number): BoltSize => ({
  name,
  mm: inches * 25.4,
  system: "sae",
  pitches: [{ label: `${name}-${unc} UNC (${unc} TPI)`, pitchMm: 25.4 / unc }, { label: `${name}-${unf} UNF (${unf} TPI)`, pitchMm: 25.4 / unf }],
});
const BOLTS: BoltSize[] = [
  metricBolt(2, 0.4), metricBolt(2.5, 0.45), metricBolt(3, 0.5), metricBolt(4, 0.7), metricBolt(5, 0.8), metricBolt(6, 1.0, [0.75]),
  metricBolt(8, 1.25, [1.0]), metricBolt(10, 1.5, [1.25, 1.0]), metricBolt(12, 1.75, [1.5, 1.25]), metricBolt(14, 2.0, [1.5]),
  metricBolt(16, 2.0, [1.5]), metricBolt(18, 2.5, [1.5]), metricBolt(20, 2.5, [1.5]), metricBolt(22, 2.5, [1.5]), metricBolt(24, 3.0, [2.0]),
  saeBolt("#2", 0.086, 56, 64), saeBolt("#4", 0.112, 40, 48), saeBolt("#6", 0.138, 32, 40), saeBolt("#8", 0.164, 32, 36),
  saeBolt("#10", 0.19, 24, 32), saeBolt("#12", 0.216, 24, 28), saeBolt("1/4″", 0.25, 20, 28), saeBolt("5/16″", 0.3125, 18, 24),
  saeBolt("3/8″", 0.375, 16, 24), saeBolt("7/16″", 0.4375, 14, 20), saeBolt("1/2″", 0.5, 13, 20), saeBolt("9/16″", 0.5625, 12, 18),
  saeBolt("5/8″", 0.625, 11, 18), saeBolt("3/4″", 0.75, 10, 16), saeBolt("7/8″", 0.875, 9, 14), saeBolt("1″", 1, 8, 12),
];
/** Thread crests sit a hair under nominal, so compare against ~98% of the nominal size. */
const nearestBolts = (mm: number, system: BoltSize["system"]) => BOLTS
  .filter((bolt) => bolt.system === system)
  .map((bolt) => ({ bolt, delta: mm - bolt.mm * 0.985 }))
  .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));

/* Drill bits -------------------------------------------------------- */
const NUMBER_DRILLS = [0.228, 0.221, 0.213, 0.209, 0.2055, 0.204, 0.201, 0.199, 0.196, 0.1935, 0.191, 0.189, 0.185, 0.182, 0.18, 0.177, 0.173, 0.1695, 0.166, 0.161, 0.159, 0.157, 0.154, 0.152, 0.1495, 0.147, 0.144, 0.1405, 0.136, 0.1285, 0.12, 0.116, 0.113, 0.111, 0.11, 0.1065, 0.104, 0.1015, 0.0995, 0.098, 0.096, 0.0935, 0.089, 0.086, 0.082, 0.081, 0.0785, 0.076, 0.073, 0.07, 0.067, 0.0635, 0.0595, 0.055, 0.052, 0.0465, 0.043, 0.042, 0.041, 0.04];
const LETTER_DRILLS = [0.234, 0.238, 0.242, 0.246, 0.25, 0.257, 0.261, 0.266, 0.272, 0.277, 0.281, 0.29, 0.295, 0.302, 0.316, 0.323, 0.332, 0.339, 0.348, 0.358, 0.368, 0.377, 0.386, 0.397, 0.404, 0.413];
const GAUGE_DRILLS = [
  ...NUMBER_DRILLS.map((inches, index) => ({ name: `#${index + 1}`, mm: inches * 25.4 })),
  ...LETTER_DRILLS.map((inches, index) => ({ name: `Letter ${UK_LETTERS[index]}`, mm: inches * 25.4 })),
];

/* Wire gauge -------------------------------------------------------- */
/** AWG: d = 0.127 mm × 92^((36 − n) / 39); 0, 00, 000, 0000 are n = 0, −1, −2, −3. */
const awgDiameter = (n: number) => 0.127 * 92 ** ((36 - n) / 39);
const awgName = (n: number) => n > 0 ? `${n} AWG` : `${"0".repeat(1 - n)} AWG`;

/* Coins and batteries ------------------------------------------------ */
type Item = { name: string; group: string; d: number; t: number; second: "thick" | "long" };
const coin = (group: string, name: string, d: number, t: number): Item => ({ name, group, d, t, second: "thick" });
const cell = (name: string, d: number, t: number): Item => ({ name, group: "Coin / button cell", d, t, second: "thick" });
const cylinder = (name: string, d: number, length: number): Item => ({ name, group: "Battery", d, t: length, second: "long" });
const ITEMS: Item[] = [
  coin("US coin", "Penny (1¢)", 19.05, 1.52), coin("US coin", "Nickel (5¢)", 21.21, 1.95), coin("US coin", "Dime (10¢)", 17.91, 1.35),
  coin("US coin", "Quarter (25¢)", 24.26, 1.75), coin("US coin", "Half dollar", 30.61, 2.15), coin("US coin", "Dollar coin", 26.49, 2.0),
  coin("Canadian coin", "Nickel (5¢)", 21.2, 1.76), coin("Canadian coin", "Dime (10¢)", 18.03, 1.22), coin("Canadian coin", "Quarter (25¢)", 23.88, 1.58),
  coin("Canadian coin", "Loonie ($1)", 26.5, 1.95), coin("Canadian coin", "Toonie ($2)", 28.0, 1.8),
  coin("Euro coin", "1 cent", 16.25, 1.67), coin("Euro coin", "2 cent", 18.75, 1.67), coin("Euro coin", "5 cent", 21.25, 1.67),
  coin("Euro coin", "10 cent", 19.75, 1.93), coin("Euro coin", "20 cent", 22.25, 2.14), coin("Euro coin", "50 cent", 24.25, 2.38),
  coin("Euro coin", "€1", 23.25, 2.33), coin("Euro coin", "€2", 25.75, 2.2),
  coin("UK coin", "1p", 20.3, 1.65), coin("UK coin", "2p", 25.9, 2.03), coin("UK coin", "5p", 18.0, 1.89), coin("UK coin", "10p", 24.5, 1.85),
  coin("UK coin", "20p", 21.4, 1.7), coin("UK coin", "50p", 27.3, 1.78), coin("UK coin", "£1", 23.43, 2.8), coin("UK coin", "£2", 28.4, 2.5),
  cell("CR2032", 20, 3.2), cell("CR2025", 20, 2.5), cell("CR2016", 20, 1.6), cell("CR2450", 24.5, 5.0), cell("CR2430", 24.5, 3.0),
  cell("CR2477", 24.5, 7.7), cell("CR2330", 23, 3.0), cell("CR1632", 16, 3.2), cell("CR1620", 16, 2.0), cell("CR1616", 16, 1.6),
  cell("CR1225", 12.5, 2.5), cell("CR1220", 12.5, 2.0), cell("CR927", 9.5, 2.7), cell("LR44 / AG13 / 357", 11.6, 5.4),
  cell("LR1130 / AG10 / 389", 11.6, 3.05), cell("LR41 / AG3 / 392", 7.9, 3.6), cell("SR626 / AG4 / 377", 6.8, 2.6),
  cylinder("AAAA", 8.3, 42.5), cylinder("AAA", 10.5, 44.5), cylinder("AA (or 14500 Li-ion)", 14.5, 50.5), cylinder("C", 26.2, 50),
  cylinder("D", 34.2, 61.5), cylinder("CR123A", 17, 34.5), cylinder("CR2", 15.6, 27), cylinder("18650 Li-ion", 18.5, 65),
  cylinder("21700 Li-ion", 21, 70), cylinder("A23 (12 V)", 10.3, 28.5),
];

/* ------------------------------------------------------------------ */
/* Caliper                                                            */
/* ------------------------------------------------------------------ */

const STRIP_HEIGHT = 58;

/**
 * Two vertical measuring lines over a bright measuring field. Lines only move
 * from the handle strip under the panel, so a finger or a metal bolt resting
 * on the glass can never grab them.
 */
function Caliper({ scale, initialGapMm, onPx, combPitchMm = null, panel }: { scale: number; initialGapMm: number; onPx: (px: number) => void; combPitchMm?: number | null; panel: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onPxRef = useRef(onPx);
  const [panelHeight, setPanelHeight] = useState(240);
  const [view, setView] = useState(() => typeof window === "undefined" ? { w: 390, h: 844 } : { w: window.innerWidth, h: window.innerHeight });
  const [jaws, setJaws] = useState<[number, number]>(() => {
    const width = typeof window === "undefined" ? 390 : window.innerWidth;
    const gap = Math.min(Math.max(4, initialGapMm * scale), width - 30);
    return [width / 2 - gap / 2, width / 2 + gap / 2];
  });
  const [active, setActive] = useState<0 | 1>(1);
  const drag = useRef<{ id: number; jaw: 0 | 1; start: number; origin: number } | null>(null);

  useEffect(() => { onPxRef.current = onPx; }, [onPx]);
  useEffect(() => { onPxRef.current(Math.abs(jaws[1] - jaws[0])); }, [jaws]);
  useEffect(() => {
    const element = panelRef.current;
    const measure = () => {
      if (element) setPanelHeight(element.getBoundingClientRect().height);
      setView({ w: window.innerWidth, h: window.innerHeight });
    };
    measure();
    const observer = element ? new ResizeObserver(measure) : null;
    if (element) observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const moveJaw = (jaw: 0 | 1, x: number) => setJaws((current) => {
    const next: [number, number] = [current[0], current[1]];
    next[jaw] = clamp(x, 1, view.w - 1);
    return next;
  });
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const jaw: 0 | 1 = Math.abs(event.clientX - jaws[0]) <= Math.abs(event.clientX - jaws[1]) ? 0 : 1;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, jaw, start: event.clientX, origin: jaws[jaw] };
    setActive(jaw);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    moveJaw(current.jaw, current.origin + event.clientX - current.start);
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  /** Grow (+1) or shrink (−1) the gap by a twentieth of a millimeter using the last-touched line. */
  const nudge = (sign: 1 | -1) => {
    const other = jaws[active === 0 ? 1 : 0];
    const away = Math.sign(jaws[active] - other) || (active === 1 ? 1 : -1);
    moveJaw(active, jaws[active] + sign * away * FINE_STEP_MM * scale);
  };

  const fieldTop = panelHeight + STRIP_HEIGHT;
  const left = Math.min(jaws[0], jaws[1]);
  const right = Math.max(jaws[0], jaws[1]);
  const combLines: number[] = [];
  if (combPitchMm && combPitchMm > 0) {
    const step = combPitchMm * scale;
    for (let y = 0; y < view.h - fieldTop && combLines.length < 400; y += step) combLines.push(y);
  }
  return <div className="caliper">
    <div ref={panelRef} className="caliper-panel">
      {panel}
      <div className="caliper-fine">
        <button aria-label="Shrink gap slightly" onClick={() => nudge(-1)}>−</button>
        <span>Fine-tune the {active === 0 ? "left" : "right"} line</span>
        <button aria-label="Grow gap slightly" onClick={() => nudge(1)}>+</button>
      </div>
    </div>
    <div className="caliper-strip" style={{ top: panelHeight }} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
      <span className="caliper-strip-hint">drag the lines from here</span>
      {jaws.map((x, index) => <span key={index} className={`caliper-knob ${active === index ? "active" : ""}`} style={{ transform: `translateX(${x}px)` }} />)}
    </div>
    <div className="caliper-field" style={{ top: fieldTop }}>
      {combLines.length > 0 && <svg className="caliper-comb" width={view.w} height={view.h - fieldTop} aria-hidden="true">
        {combLines.map((y) => <line key={y} x1="0" x2={view.w} y1={y + 0.5} y2={y + 0.5} />)}
      </svg>}
      <div className="caliper-gap" style={{ left, width: right - left }} />
    </div>
    {jaws.map((x, index) => <div key={index} className={`caliper-jaw ${active === index ? "active" : ""}`} style={{ top: panelHeight, transform: `translateX(${x}px)` }} />)}
  </div>;
}

function PanelHeader({ title, onBack, backLabel = "Tools" }: { title: string; onBack: () => void; backLabel?: string }) {
  return <div className="tool-panel-header"><button onClick={onBack}>‹ {backLabel}</button><span>{title}</span></div>;
}

function Readout({ mm, children }: { mm: number; children?: ReactNode }) {
  return <div className="tool-readout"><strong>{mmText(mm, 2)}</strong><span>{inchDecimal(mm)}</span>{children}</div>;
}

/* ------------------------------------------------------------------ */
/* Card calibration                                                   */
/* ------------------------------------------------------------------ */

function CardCalibration({ scale, onSave, onBack }: { scale: number; onSave: (scale: number) => void; onBack: () => void }) {
  const [px, setPx] = useState(CARD_SHORT_MM * scale);
  const nextScale = px / CARD_SHORT_MM;
  const change = (nextScale / scale - 1) * 100;
  const valid = nextScale >= 2.5 && nextScale <= 10;
  return <Caliper scale={scale} initialGapMm={CARD_SHORT_MM} onPx={setPx} panel={<>
    <PanelHeader title="Card calibration" onBack={onBack} />
    <p className="tool-step">Lay any bank card or ID card flat on the screen, long edge running top to bottom. Move the lines to its left and right edges. Look straight down.</p>
    <div className="tool-readout"><strong>{nextScale.toFixed(3)} px/mm</strong><span>{Math.abs(change) < 0.05 ? "matches current scale" : `${change > 0 ? "+" : ""}${change.toFixed(1)}% vs current`}</span></div>
    <div className="tool-actions"><button className="action-button" disabled={!valid} onClick={() => onSave(nextScale)}>Save screen scale</button></div>
  </>} />;
}

/* ------------------------------------------------------------------ */
/* Perimeter tools (ring, wrist)                                      */
/* ------------------------------------------------------------------ */

type PerimeterStep = { group: "base" | "knuckle"; title: string; hint: string };
type PerimeterConfig = { id: "ring" | "wrist"; name: string; startGapMm: number; intro: ReactNode; steps: PerimeterStep[] };

const RING: PerimeterConfig = {
  id: "ring",
  name: "Ring sizer",
  startGapMm: 18,
  intro: <>Lay the finger down the screen with the fingertip pointing at the top. You&apos;ll measure its width at four roll angles where the ring sits, then two at the knuckle. PhoneRoll turns those widths into the true circumference.</>,
  steps: [
    { group: "base", title: "Palm down", hint: "Measure where the ring sits, between the knuckle and the palm." },
    { group: "base", title: "Roll 45°, thumb up", hint: "Same spot. Roll the hand halfway toward thumb-on-top." },
    { group: "base", title: "Palm sideways", hint: "Thumb straight up, same spot on the finger." },
    { group: "base", title: "Roll 45°, pinky up", hint: "Roll the other way from palm down, halfway to pinky-on-top." },
    { group: "knuckle", title: "Knuckle, palm down", hint: "Now measure across the widest part of the middle knuckle." },
    { group: "knuckle", title: "Knuckle, palm sideways", hint: "Thumb up, still across the knuckle." },
  ],
};
const WRIST: PerimeterConfig = {
  id: "wrist",
  name: "Wrist & bracelet",
  startGapMm: 55,
  intro: <>Lay the forearm across the phone so the wrist runs down the screen, just above the wrist bone where a watch sits. Four roll angles give the wrist&apos;s true circumference.</>,
  steps: [
    { group: "base", title: "Palm down", hint: "Measure just above the wrist bone." },
    { group: "base", title: "Roll 45°, thumb up", hint: "Same spot, rolled halfway to thumb-on-top." },
    { group: "base", title: "Palm sideways", hint: "Thumb straight up." },
    { group: "base", title: "Roll 45°, pinky up", hint: "Rolled the other way from palm down." },
  ],
};

function PerimeterTool({ config, scale, formatLength, onSaveMemory, onBack }: { config: PerimeterConfig; scale: number; formatLength: (mm: number) => string; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [phase, setPhase] = useState<"intro" | "measure" | "result">("intro");
  const [contact, setContact] = useState<"touch" | "hover">("touch");
  const [index, setIndex] = useState(0);
  const [widths, setWidths] = useState<Array<number | null>>(() => config.steps.map(() => null));
  const [liveMm, setLiveMm] = useState(config.startGapMm);
  const [saved, setSaved] = useState(false);
  const step = config.steps[index];
  const groupSteps = config.steps.filter((candidate) => candidate.group === step?.group);
  const groupIndex = groupSteps.indexOf(step);

  const capture = () => {
    const next = [...widths];
    next[index] = liveMm;
    setWidths(next);
    if (index + 1 < config.steps.length) setIndex(index + 1);
    else setPhase("result");
  };
  const back = () => {
    if (index === 0) setPhase("intro");
    else setIndex(index - 1);
  };
  const restart = () => {
    setWidths(config.steps.map(() => null));
    setIndex(0);
    setSaved(false);
    setPhase("intro");
  };

  if (phase === "intro") {
    return <section className="tools-screen"><header className="page-header"><button onClick={onBack}>‹ Tools</button><span>{config.name}</span></header><div className="tools-card">
      <h1>{config.name}</h1>
      <p>{config.intro}</p>
      <div className="tool-option-group">
        <strong>How will it touch the screen?</strong>
        <div className="segmented-control tool-segmented"><button className={contact === "touch" ? "selected" : ""} onClick={() => setContact("touch")}>Resting lightly</button><button className={contact === "hover" ? "selected" : ""} onClick={() => setContact("hover")}>Hovering above</button></div>
        <span>{contact === "touch" ? "Soft skin flattens on glass, so each width is trimmed 3%. Barely touch for best results." : "No squish correction. Keep your eye straight above each line so they don't shift."}</span>
      </div>
      <button className="action-button tools-wide-button" onClick={() => { setIndex(0); setPhase("measure"); }}>Start measuring</button>
    </div></section>;
  }

  if (phase === "measure" && step) {
    return <Caliper key={index} scale={scale} initialGapMm={widths[index] ?? widths[index - 1] ?? config.startGapMm} onPx={(px) => setLiveMm(px / scale)} panel={<>
      <PanelHeader title={config.name} onBack={onBack} />
      <p className="tool-step-count">{config.id === "ring" ? (step.group === "base" ? "Ring spot" : "Knuckle") : "Wrist"} · {groupIndex + 1} of {groupSteps.length} <span className="tool-dots">{config.steps.map((_, dot) => <i key={dot} className={dot < index ? "done" : dot === index ? "now" : ""} />)}</span></p>
      <h2 className="tool-title">{step.title}</h2>
      <p className="tool-step">{step.hint} Touch each line to an edge.</p>
      <div className="tool-measure-row">
        <Readout mm={liveMm} />
        <div className="tool-actions"><button className="plain-button" onClick={back}>Back</button><button className="action-button" onClick={capture}>{index + 1 < config.steps.length ? "Capture" : "Finish"}</button></div>
      </div>
    </>} />;
  }

  const factor = contact === "touch" ? SQUISH_FACTOR : 1;
  const groupWidths = (group: PerimeterStep["group"]) => config.steps.map((candidate, at) => candidate.group === group ? widths[at] : null).filter((width): width is number => width !== null);
  const base = cauchyPerimeter(groupWidths("base")) * factor;
  const knuckleWidths = groupWidths("knuckle");
  const knuckle = knuckleWidths.length ? cauchyPerimeter(knuckleWidths) * factor : null;

  if (config.id === "ring") {
    const fit = knuckle !== null && knuckle > base ? (base + knuckle) / 2 : base;
    const save = () => { onSaveMemory([`Ring US ${usRingLabel(fit)} · ${fit.toFixed(1)} mm`]); setSaved(true); };
    return <section className="tools-screen"><header className="page-header"><button onClick={onBack}>‹ Tools</button><span>{config.name}</span></header><div className="tools-card">
      <p className="step-count">Your ring size</p>
      <div className="tool-result-hero"><strong>US {usRingLabel(fit)}</strong><span>UK {ukRingLabel(fit)} · EU {euRingLabel(fit)} · {mmText(fit)} around · {mmText(fit / Math.PI)} across</span></div>
      <div className="tool-result-list">
        <div><span>Where the ring sits</span><strong>{mmText(base)} · US {usRingLabel(base)}</strong></div>
        {knuckle !== null && <div><span>Over the knuckle</span><strong>{mmText(knuckle)} · US {usRingLabel(knuckle)}</strong></div>}
      </div>
      <p>{knuckle !== null && knuckle > base ? "Your knuckle is bigger than the base, so the best fit is halfway between: it slides over the knuckle without spinning loose at the base. Wide bands (6 mm+) usually need about a half size larger." : "Your knuckle isn't bigger than the ring spot, so the base measurement is your size. Wide bands (6 mm+) usually need about a half size larger."}</p>
      <p className="tool-fineprint">Fingers swell when warm and shrink when cold. For a ring you&apos;ll wear daily, measure at the end of the day at room temperature.</p>
      <div className="tool-actions"><button className="plain-button" onClick={restart}>Measure again</button><button className="action-button" disabled={saved} onClick={save}>{saved ? "Saved to memory" : "Save to memory"}</button></div>
    </div></section>;
  }

  const save = () => { onSaveMemory([formatLength(base)]); setSaved(true); };
  const ease = [{ label: "Snug bracelet", add: 13 }, { label: "Comfort bracelet", add: 19 }, { label: "Loose bracelet", add: 25 }];
  return <section className="tools-screen"><header className="page-header"><button onClick={onBack}>‹ Tools</button><span>{config.name}</span></header><div className="tools-card">
    <p className="step-count">Your wrist</p>
    <div className="tool-result-hero"><strong>{inchFraction(base / 25.4, 8)}</strong><span>{mmText(base)} · {(base / 10).toFixed(1)} cm around</span></div>
    <div className="tool-result-list">
      {ease.map((option) => <div key={option.label}><span>{option.label}</span><strong>{inchFraction((base + option.add) / 25.4, 4)} · {((base + option.add) / 10).toFixed(1)} cm</strong></div>)}
    </div>
    <p>Watch bands are sold by wrist size, so look for a band whose range includes {inchFraction(base / 25.4, 8)} ({(base / 10).toFixed(1)} cm), ideally near the middle of its range.</p>
    <div className="tool-actions"><button className="plain-button" onClick={restart}>Measure again</button><button className="action-button" disabled={saved} onClick={save}>{saved ? "Saved to memory" : "Save to memory"}</button></div>
  </div></section>;
}

/* ------------------------------------------------------------------ */
/* Match tools (bolt, drill, wire, coin & battery)                    */
/* ------------------------------------------------------------------ */

type Match = { name: string; detail: string };

function MatchList({ matches }: { matches: Match[] }) {
  return <div className="tool-matches">{matches.map((match, index) => <div key={`${match.name}-${index}`} className={index === 0 ? "best" : ""}><strong>{match.name}</strong><span>{match.detail}</span></div>)}</div>;
}

function SaveButton({ label, onSaveMemory }: { label: string; onSaveMemory: (parts: string[]) => void }) {
  const [savedLabel, setSavedLabel] = useState("");
  const saved = savedLabel === label;
  return <button className="action-button" disabled={saved} onClick={() => { onSaveMemory([label]); setSavedLabel(label); }}>{saved ? "Saved" : "Save"}</button>;
}

function BoltTool({ scale, onSaveMemory, onBack }: { scale: number; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [mm, setMm] = useState(6);
  const [gauge, setGauge] = useState(false);
  const [pitchIndex, setPitchIndex] = useState(0);
  const metric = nearestBolts(mm, "metric");
  const sae = nearestBolts(mm, "sae");
  const best = [metric[0], sae[0]].sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta))[0];
  const candidates = [metric[0], sae[0], metric[1], sae[1]].flatMap((match) => match.bolt.pitches);
  const pitch = candidates[pitchIndex % candidates.length];
  const cycle = (step: 1 | -1) => setPitchIndex((current) => (current + step + candidates.length) % candidates.length);
  return <Caliper scale={scale} initialGapMm={6} onPx={(px) => setMm(px / scale)} combPitchMm={gauge ? pitch.pitchMm : null} panel={<>
    <PanelHeader title="Bolt & thread" onBack={onBack} />
    {gauge
      ? <p className="tool-step">Lay the bolt along the blue lines. The right pitch puts a line on every thread crest all the way down; the wrong one drifts off.</p>
      : <p className="tool-step">Lay the bolt down the screen. Touch the lines to the outside of the threads.</p>}
    <div className="tool-measure-row">
      <Readout mm={mm} />
      <div className="tool-actions"><button className={gauge ? "action-button" : "plain-button outline"} onClick={() => setGauge(!gauge)}>Thread gauge</button><SaveButton label={gauge ? pitch.label : `${best.bolt.name} bolt`} onSaveMemory={onSaveMemory} /></div>
    </div>
    {gauge
      ? <div className="tool-pitch"><button aria-label="Previous pitch" onClick={() => cycle(-1)}>‹</button><div><strong>{pitch.label}</strong><span>{pitch.pitchMm.toFixed(3)} mm between crests</span></div><button aria-label="Next pitch" onClick={() => cycle(1)}>›</button></div>
      : <MatchList matches={[
        { name: metric[0].bolt.name, detail: `metric · ${signedDelta(metric[0].delta)}` },
        { name: sae[0].bolt.name, detail: `SAE · ${signedDelta(sae[0].delta)}` },
      ].sort((a, b) => (a.name === best.bolt.name ? -1 : b.name === best.bolt.name ? 1 : 0))} />}
  </>} />;
}

function DrillTool({ scale, onSaveMemory, onBack }: { scale: number; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [mm, setMm] = useState(6.35);
  const fraction = inchFraction(mm / 25.4, 64);
  const metricSize = Math.round(mm * 10) / 10;
  const gauge = [...GAUGE_DRILLS].sort((a, b) => Math.abs(a.mm - mm) - Math.abs(b.mm - mm))[0];
  const gaugeClose = Math.abs(gauge.mm - mm) < 0.25;
  return <Caliper scale={scale} initialGapMm={6.35} onPx={(px) => setMm(px / scale)} panel={<>
    <PanelHeader title="Drill bit" onBack={onBack} />
    <p className="tool-step">Lay the bit down the screen and measure across the smooth shank, not the twisted flutes.</p>
    <div className="tool-measure-row"><Readout mm={mm} /><div className="tool-actions"><SaveButton label={`Drill ${fraction} / ${metricSize.toFixed(1)} mm`} onSaveMemory={onSaveMemory} /></div></div>
    <MatchList matches={[
      { name: fraction, detail: "fractional (1/64″ steps)" },
      { name: `${metricSize.toFixed(1)} mm`, detail: "metric" },
      ...(gaugeClose ? [{ name: gauge.name, detail: `wire/letter gauge · ${(gauge.mm / 25.4).toFixed(4)}″` }] : []),
    ]} />
  </>} />;
}

function WireTool({ scale, onSaveMemory, onBack }: { scale: number; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [mm, setMm] = useState(1.63);
  const raw = mm > 0 ? 36 - 39 * Math.log(mm / 0.127) / Math.log(92) : 40;
  const gauge = clamp(Math.round(raw), -3, 40);
  const neighbors = [gauge - 1, gauge + 1].filter((n) => n >= -3 && n <= 40);
  return <Caliper scale={scale} initialGapMm={1.63} onPx={(px) => setMm(px / scale)} panel={<>
    <PanelHeader title="Wire gauge" onBack={onBack} />
    <p className="tool-step">Strip a bit of insulation and measure the bare copper. For stranded wire, twist the strands tight first and expect it to read about one gauge thicker.</p>
    <div className="tool-measure-row"><Readout mm={mm} /><div className="tool-actions"><SaveButton label={`Wire ${awgName(gauge)}`} onSaveMemory={onSaveMemory} /></div></div>
    <MatchList matches={[
      { name: awgName(gauge), detail: `${awgDiameter(gauge).toFixed(2)} mm nominal` },
      ...neighbors.map((n) => ({ name: awgName(n), detail: `${awgDiameter(n).toFixed(2)} mm` })),
    ]} />
    {mm < 1 && <p className="tool-fineprint">Thin wire is only a few screen pixels wide, so double-check with the fine-tune buttons.</p>}
  </>} />;
}

function IdentifyTool({ scale, onSaveMemory, onBack }: { scale: number; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [phase, setPhase] = useState<"diameter" | "second">("diameter");
  const [mm, setMm] = useState(20);
  const [diameter, setDiameter] = useState<number | null>(null);
  const d = phase === "diameter" ? mm : diameter ?? mm;
  const second = phase === "second" ? mm : null;
  const ranked = ITEMS
    .map((item) => ({ item, score: Math.abs(item.d - d) + (second === null ? 0 : Math.abs(item.t - second) * 1.5) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 4);
  const top = ranked[0].item;
  return <Caliper key={phase} scale={scale} initialGapMm={phase === "diameter" ? 20 : 3} onPx={(px) => setMm(px / scale)} panel={<>
    <PanelHeader title="Coin & battery ID" onBack={onBack} />
    {phase === "diameter"
      ? <p className="tool-step">Lay it flat on the screen and measure straight across (for a cylinder battery, across its round end).</p>
      : <p className="tool-step">Diameter locked at {mmText(diameter ?? 0, 2)}. Now measure the thickness (stand it on edge) or, for a cylinder, its length.</p>}
    <div className="tool-measure-row">
      <Readout mm={mm} />
      <div className="tool-actions">
        {phase === "diameter"
          ? <button className="plain-button outline" onClick={() => { setDiameter(mm); setPhase("second"); }}>Add thickness</button>
          : <button className="plain-button outline" onClick={() => setPhase("diameter")}>Re-measure</button>}
        <SaveButton label={`${top.name} (${top.group})`} onSaveMemory={onSaveMemory} />
      </div>
    </div>
    <MatchList matches={ranked.map(({ item }) => ({ name: item.name, detail: `${item.group} · ${item.d} mm × ${item.t} mm ${item.second === "long" ? "long" : "thick"}` }))} />
  </>} />;
}

/* ------------------------------------------------------------------ */
/* Tools home                                                         */
/* ------------------------------------------------------------------ */

const TOOL_LIST: Array<{ id: Exclude<ToolId, "home" | "card">; title: string; detail: string }> = [
  { id: "ring", title: "Ring sizer", detail: "Finger widths at 4 angles → circumference → US, UK and EU size" },
  { id: "wrist", title: "Wrist & bracelet", detail: "Wrist circumference, bracelet sizes and watch band fit" },
  { id: "bolt", title: "Bolt & thread", detail: "Diameter to M- or SAE size, plus an on-screen thread-pitch gauge" },
  { id: "drill", title: "Drill bit", detail: "Fractional, metric and number/letter gauge sizes" },
  { id: "wire", title: "Wire gauge", detail: "Bare conductor to AWG" },
  { id: "identify", title: "Coin & battery ID", detail: "“That's a CR2032.” Coins and common cells by size" },
];

export function ToolsScreen({ scale, scaleSource, formatLength, onScale, onSaveMemory, onBack }: { scale: number; scaleSource: ScaleSource; formatLength: (mm: number) => string; onScale: (scale: number) => void; onSaveMemory: (parts: string[]) => void; onBack: () => void }) {
  const [tool, setTool] = useState<ToolId>("home");
  const [savedNotice, setSavedNotice] = useState("");
  const home = () => setTool("home");
  if (tool === "card") return <CardCalibration scale={scale} onBack={home} onSave={(next) => { onScale(next); setSavedNotice(`Screen scale saved: ${next.toFixed(3)} px/mm.`); home(); }} />;
  if (tool === "ring") return <PerimeterTool config={RING} scale={scale} formatLength={formatLength} onSaveMemory={onSaveMemory} onBack={home} />;
  if (tool === "wrist") return <PerimeterTool config={WRIST} scale={scale} formatLength={formatLength} onSaveMemory={onSaveMemory} onBack={home} />;
  if (tool === "bolt") return <BoltTool scale={scale} onSaveMemory={onSaveMemory} onBack={home} />;
  if (tool === "drill") return <DrillTool scale={scale} onSaveMemory={onSaveMemory} onBack={home} />;
  if (tool === "wire") return <WireTool scale={scale} onSaveMemory={onSaveMemory} onBack={home} />;
  if (tool === "identify") return <IdentifyTool scale={scale} onSaveMemory={onSaveMemory} onBack={home} />;
  const carded = scaleSource === "card";
  return <section className="tools-screen"><header className="page-header"><button onClick={onBack}>‹ Ruler</button><span>Tools</span></header><div className="tools-card">
    <h1>Screen caliper</h1>
    <p>The screen itself is the ruler. Lay something on the glass and close two lines on it.</p>
    <div className={`settings-group tool-scale ${carded ? "ok" : "warn"}`}>
      <strong>{carded ? "Card-calibrated" : "Not card-calibrated"}</strong>
      <p>{carded ? `${scale.toFixed(3)} px/mm, checked against a card.` : "A 2% scale error is about half a ring size. Calibrate once with any bank or ID card (it also sharpens the tape)."}</p>
      {savedNotice && <p className="tool-saved">{savedNotice}</p>}
      <button className={carded ? "plain-button" : "action-button tools-wide-button"} onClick={() => setTool("card")}>{carded ? "Recalibrate with a card" : "Calibrate with a card"}</button>
    </div>
    <div className="tool-list">{TOOL_LIST.map((entry) => <button key={entry.id} className="tool-row" onClick={() => setTool(entry.id)}><div><strong>{entry.title}</strong><span>{entry.detail}</span></div><em>›</em></button>)}</div>
  </div></section>;
}
