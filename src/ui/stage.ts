// The scrolling chart. Everything is drawn relative to the "now" line; distance
// is real time, so slowing a song down visibly spreads the strums out.
import type { Chart } from "../analysis/chart";
import { shapeName } from "../analysis/music";
import { isGood, shapeFor, verdict, type Mode, type PlayEvent, type Setup } from "../audio/scoring";
import type { TempoMap } from "../audio/timing";

const C = { ink: "#eef3ee", soft: "#93a49a", line: "#33413a", bar: "#5b6d63", block: "#294337", blockNow: "#1d6b4f", now: "#f2c14e", good: "#58d68d", bad: "#ff7b6e" };
const FONT = "Roboto, system-ui, 'Segoe UI', sans-serif";

export interface View {
  map: TempoMap; chart: Chart; events: PlayEvent[]; extras: { t: number }[]; mode: Mode; rate: number; setup: Setup;
  loop: { start: number; end: number } | null;
}

export function drawStage(canvas: HTMLCanvasElement, v: View, now: number): void {
  const g = canvas.getContext("2d")!, dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const pps = Math.max(130, Math.min(190, w / 6)) / v.rate, nowX = Math.round(w * 0.2), X = (t: number) => nowX + (t - now) * pps;
  const t0 = now - nowX / pps - 0.5, t1 = now + (w - nowX) / pps + 0.5, top = 62, bottom = h - 46;
  if (v.loop) { g.fillStyle = "rgb(242 193 78 / .09)"; g.fillRect(X(v.loop.start), 0, (v.loop.end - v.loop.start) * pps, h); }

  g.textBaseline = "middle";
  for (let b = Math.floor(v.map.timeToBeat(t0)); b <= Math.ceil(v.map.timeToBeat(t1)); b++) {
    const t = v.map.beatToTime(b), p = v.map.position(t + 0.001), x = X(t), bar = p.beat === 1 && p.bar > 0;
    g.fillStyle = bar ? C.bar : C.line;
    g.fillRect(Math.round(x), bar ? 8 : top, bar ? 2 : 1, bar ? h - 16 : bottom - top);
    if (bar) { g.fillStyle = C.soft; g.font = `12px ${FONT}`; g.textAlign = "left"; g.fillText(String(p.bar), x + 6, h - 14); }
  }
  g.font = `700 20px ${FONT}`; g.textAlign = "left";
  for (const c of v.chart.chords) {
    if (c.end < t0 || c.t > t1) continue;
    const x = X(c.t), cw = X(c.end) - x - 4;
    if (cw <= 0) continue;
    g.fillStyle = now >= c.t && now < c.end ? C.blockNow : C.block;
    g.beginPath(); g.roundRect(x + 3, 12, cw, 36, Math.min(7, cw / 2)); g.fill();
    g.save(); g.clip();
    g.fillStyle = C.ink;
    // Keep the name of a long chord visible until the chord ends.
    g.fillText(shapeName(shapeFor(c, v.setup)), Math.min(Math.max(x + 13, 8), Math.max(x + 13, x + cw - 40)), 31);
    g.restore();
  }

  let labelEnd = -Infinity;
  const colour = (e: PlayEvent) => (e.timing !== null ? (isGood(e) ? C.good : C.bad) : e.t < now - 0.02 ? C.soft : C.ink);
  const mid = (top + bottom) / 2, gap = (bottom - top - 22) / 5, Y = (s: number) => top + 11 + (5 - s) * gap;
  if (v.mode === "tab") { g.fillStyle = C.bar; for (let s = 0; s < 6; s++) g.fillRect(0, Math.round(Y(s)), w, 1); }
  for (const e of v.events) {
    if (e.t < t0) continue;
    if (e.t > t1) break;
    const x = X(e.t);
    if (e.frets) {
      g.font = `700 16px ${FONT}`; g.textAlign = "center";
      for (const n of e.frets) {
        const tw = g.measureText(String(n.fret)).width + 8;
        g.fillStyle = "#17201c"; g.fillRect(x - tw / 2, Y(n.string) - 10, tw, 20);
        g.fillStyle = colour(e); g.fillText(String(n.fret), x, Y(n.string) + 1);
      }
    } else {
      const len = 34 + 34 * e.accent, s = e.dir === "U" ? 1 : -1, tip = mid - (s * len) / 2, tail = mid + (s * len) / 2;
      g.strokeStyle = g.fillStyle = colour(e);
      g.lineWidth = 4; g.lineCap = "round";
      g.beginPath(); g.moveTo(x, tail); g.lineTo(x, tip + s * 8); g.stroke();
      g.beginPath(); g.moveTo(x, tip); g.lineTo(x - 8, tip + s * 13); g.lineTo(x + 8, tip + s * 13); g.closePath(); g.fill();
    }
    if (e.timing === null) continue;
    // Dense strumming has no room for words: say it once, mark the rest.
    g.font = `600 12px ${FONT}`; g.textAlign = "center";
    let text = isGood(e) ? "✓" : verdict(e), half = g.measureText(text).width / 2;
    if (x - half < labelEnd + 6) { text = isGood(e) ? "✓" : "✕"; half = 5; }
    if (x - half < labelEnd + 2) continue;
    labelEnd = x + half;
    g.fillStyle = isGood(e) ? C.good : C.bad;
    g.fillText(text, x, bottom + 12);
  }
  g.fillStyle = C.bad;
  for (const e of v.extras) if (e.t > t0 && e.t < t1) g.fillRect(X(e.t) - 1.5, bottom - 10, 3, 10);
  g.fillStyle = C.now;
  g.fillRect(nowX - 1.5, 4, 3, h - 8);
}
