import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Pause from "@mui/icons-material/Pause";
import PlayArrow from "@mui/icons-material/PlayArrow";
import Remove from "@mui/icons-material/Remove";
import Add from "@mui/icons-material/Add";
import Restore from "@mui/icons-material/SettingsBackupRestore";
import {
  Alert, Box, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Fab, FormControl, FormControlLabel,
  IconButton, InputLabel, LinearProgress, MenuItem, Select, Slider, Stack, Switch, ToggleButton, ToggleButtonGroup, Typography,
} from "@mui/material";
import type { Chart } from "../analysis/chart";
import { chordTones, keyName, soundingName, withCapo } from "../analysis/music";
import { Engine, audio, outputDelay } from "../audio/engine";
import { chroma, judgeChord, judgeNotes } from "../audio/hearing";
import { Listener, micError } from "../audio/listener";
import { Scorer, buildEvents, shapeFor, type Mode, type Setup, type Summary } from "../audio/scoring";
import { TempoMap, bpmForRate, clock, playedSeconds, rateForBpm, search } from "../audio/timing";
import { correct, decode, guitarOf, useLibrary } from "../library";
import { keepAwake } from "../native";
import type { Song } from "../store";
import { ChordBox } from "./ChordBox";
import { drawStage } from "./stage";
import { STAGE } from "./theme";

interface Settings {
  mode: Mode; rate: number; capo: number; keepShapes: boolean; click: boolean; countIn: boolean;
  loop: boolean; bars: [number, number]; guitar: number; backing: number;
}
/** The song as recorded. */
const original = (c: Chart): Settings => ({
  mode: "pattern", rate: 1, capo: c.capo, keepShapes: true, click: false, countIn: true,
  loop: false, bars: [1, Math.min(4, c.bars.length)], guitar: 0.5, backing: 0.9,
});
const MIN_RATE = 0.3, MAX_RATE = 1.5;

function useSettings(song: Song, chart: Chart) {
  const key = `settings/${song.id}`, base = useMemo(() => original(chart), [chart]);
  const [s, setS] = useState<Settings>(() => {
    try { return { ...base, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return base; }
  });
  useEffect(() => {
    // Keep only what differs, so a better chart later brings its own defaults.
    const diff = Object.entries(s).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(base[k as keyof Settings]));
    if (diff.length) localStorage.setItem(key, JSON.stringify(Object.fromEntries(diff))); else localStorage.removeItem(key);
  }, [s, base, key]);
  const change = useCallback((p: Partial<Settings>) => setS(o => ({ ...o, ...p })), []);
  const changed = JSON.stringify(s) !== JSON.stringify({ ...s, ...base });
  return { s, change, changed, reset: () => setS(base) };
}

const readLatency = () => { const v = parseFloat(localStorage.getItem("latency") ?? ""); return Number.isFinite(v) ? v : null; };

export function Player({ song, silenced }: { song: Song; silenced: boolean }) {
  const chart = song.chart!, { work } = useLibrary(), { s, change, changed, reset } = useSettings(song, chart);
  const map = useMemo(() => new TempoMap(chart.beats, chart.bars, chart.beatsPerBar), [chart]);
  const setup: Setup = useMemo(() => ({ capo: s.capo, shift: s.keepShapes ? s.capo - chart.capo : 0 }), [s.capo, s.keepShapes, chart]);
  const scorer = useMemo(() => new Scorer(buildEvents(chart, s.mode, setup)), [chart, s.mode, setup]);
  const bars = useMemo<[number, number]>(() => [Math.min(s.bars[0], chart.bars.length), Math.min(s.bars[1], chart.bars.length)], [s.bars, chart]);

  const [engine, setEngine] = useState<Engine | null>(null), [error, setError] = useState(""), [playing, setPlaying] = useState(false);
  const [mic, setMic] = useState<Listener | null>(null), [micNote, setMicNote] = useState(""), [latency, setLatency] = useState(readLatency);
  const [result, setResult] = useState<{ title: string; summary: Summary } | null>(null);
  const [hud, setHud] = useState({ t: 0, chord: 0, level: 0, ready: false }), [calibrate, setCalibrate] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null), prev = useRef(0), calibrating = useRef<number[] | null>(null);
  const delay = latency ?? outputDelay() + 0.03;

  // --- audio ---
  useEffect(() => {
    let gone = false;
    const e = new Engine(map);
    void (async () => {
      try {
        const [mix, guitar] = await Promise.all([decode(song.id), guitarOf(song.id)]);
        await e.load(mix, guitar);
        if (!gone) setEngine(e);
      } catch (err) { if (!gone) setError(err instanceof Error ? err.message : "The song could not be loaded."); }
      if (gone) e.dispose();
    })();
    return () => { gone = true; e.dispose(); keepAwake(false); };
    // The chart can change without reloading the audio.
    // eslint-disable-next-line
  }, [song.id]);
  useEffect(() => { if (engine) engine.map = map; }, [engine, map]);
  useEffect(() => { engine?.setRate(s.rate); }, [engine, s.rate]);
  // Undo the record's own tuning offset too, so a tuned guitar fits.
  useEffect(() => { engine?.setSemitones(setup.shift - chart.tuningCents / 100); }, [engine, setup, chart]);
  useEffect(() => { if (engine) { engine.guitar.gain.value = s.guitar; engine.backing.gain.value = s.backing; engine.click = s.click; } }, [engine, s.guitar, s.backing, s.click]);

  const finish = useCallback((title: string) => {
    const summary = scorer.summary(chart, setup);
    if (summary.judged) setResult({ title, summary });
  }, [scorer, chart, setup]);
  const stop = useCallback(() => {
    if (!engine?.playing) return;
    engine.pause();
    scorer.active = false;
    setPlaying(false); keepAwake(false);
    finish("This take");
  }, [engine, scorer, finish]);
  const play = useCallback(async () => {
    if (!engine || engine.playing) return;
    await audio().resume();
    if (engine.pos >= engine.duration - 0.1) engine.pos = engine.loop?.start ?? 0;
    scorer.reset();
    setResult(null);
    prev.current = engine.pos;
    engine.play(s.countIn ? chart.beatsPerBar : 0);
    if (mic) scorer.start(engine.pos - 0.05);
    setPlaying(true); keepAwake(true);
  }, [engine, scorer, mic, s.countIn, chart]);
  const seek = useCallback((t: number) => {
    if (!engine) return;
    engine.seek(t);
    prev.current = engine.pos;
    scorer.reset();
    if (mic && engine.playing) scorer.start(engine.pos);
  }, [engine, scorer, mic]);

  // Switching mode or capo mid-song starts a fresh score from here.
  useEffect(() => { if (engine?.playing && mic) scorer.start(engine.heard + 0.2); }, [scorer, mic, engine]);
  useEffect(() => {
    if (!engine) return;
    engine.loop = s.loop ? { start: map.barTime(bars[0] - 1), end: Math.min(map.barTime(bars[1]), engine.duration) } : null;
    if (engine.loop && (engine.heard < engine.loop.start - 0.01 || engine.heard >= engine.loop.end)) seek(engine.loop.start);
    // eslint-disable-next-line
  }, [engine, s.loop, bars, map]);
  useEffect(() => { if (silenced) stop(); }, [silenced, stop]);
  useEffect(() => {
    const f = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, [stop]);

  // --- listening ---
  useEffect(() => () => mic?.stop(), [mic]);
  useEffect(() => {
    if (!mic || !engine) return;
    mic.onOnset = async at => {
      if (calibrating.current) return void calibrating.current.push(at);
      if (!engine.playing) return;
      const e = scorer.hit(engine.songTime(at - delay), engine.rate);
      if (!e) return;
      const sound = await mic.after(at, 0.17), sr = audio().sampleRate;
      if (e.timing === null) return; // re-armed meanwhile
      const c = e.chord === undefined ? null : chart.chords[e.chord];
      const v = c ? judgeChord(chroma(sound, sr), chordTones(withCapo(c, -setup.shift)), e.dir === "U", setup.capo) : judgeNotes(sound, sr, e.midi!);
      e.pitch = v.ok; e.heard = v.heard;
    };
  }, [mic, engine, scorer, delay, chart, setup]);
  const listen = async (on: boolean, source?: AudioNode) => {
    setMicNote("");
    if (!on) { scorer.active = false; setMic(null); return; }
    const l = new Listener();
    try { await l.start(source); setMic(l); } catch (e) { l.stop(); setMicNote(micError(e)); }
  };

  // --- frame loop ---
  useEffect(() => {
    let id = 0, last = 0;
    const frame = (ms: number) => {
      id = requestAnimationFrame(frame);
      const now = engine?.heard ?? 0;
      if (engine?.playing) {
        engine.tick();
        if (engine.loop && now < prev.current - 0.3) {
          if (scorer.active) {
            scorer.advance(engine.loop.end + 1, engine.rate);
            finish("Last time round");
            scorer.rearm(engine.loop.start - 0.3, engine.loop.end + 0.3);
          }
        }
        prev.current = now;
        if (mic) scorer.advance(engine.songTime(audio().currentTime - delay - 0.05), engine.rate);
        if (now >= engine.duration) stop();
      }
      if (canvas.current) drawStage(canvas.current, { map, chart, events: scorer.events, extras: scorer.extras, mode: s.mode, rate: s.rate, setup, loop: engine?.loop ?? null }, now);
      if (ms - last > 90) {
        last = ms;
        const chord = search(chart.chords.map(c => c.t), now + 0.02), t = Math.round(now * 10) / 10, level = mic ? Math.round(Math.min(1, Math.sqrt(mic.level) * 1.8) * 50) / 50 : 0;
        const ready = !!engine?.playing && now < engine.pos - 0.02;
        setHud(h => (h.t === t && h.chord === chord && h.level === level && h.ready === ready ? h : { t, chord, level, ready }));
      }
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [engine, scorer, map, chart, s.mode, s.rate, setup, mic, delay, finish, stop]);
  if (import.meta.env.VITE_E2E) Object.assign(window, { gg: { engine, scorer, chart, setup, listen, setLatency } });

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("input, button, [role=combobox], [role=dialog], a")) return;
      e.preventDefault();
      if (engine?.playing) stop(); else void play();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, [engine, play, stop]);

  const pos = map.position(hud.t), bpm = Math.round(bpmForRate(s.rate, chart.bpm)), left = playedSeconds(chart.duration - hud.t, s.rate);
  const setRate = (r: number) => change({ rate: Math.min(MAX_RATE, Math.max(MIN_RATE, r)) });
  const now = chart.chords[hud.chord], next = chart.chords[hud.chord + 1], draft = chart.source === "mix";
  const shapesKey = keyName({ tonic: (chart.key.tonic - chart.capo + 12) % 12, minor: chart.key.minor });

  return (
    <Stack spacing={2}>
      {draft && <Alert severity="info">
        Draft chart. Beats and strumming get more accurate once the guitar is separated{song.status === "failed" ? `, but that stopped: ${song.error}` : work?.id === song.id && work.progress ? ` (${Math.round(work.progress * 100)}% done)` : ""}.
      </Alert>}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "1.25fr 1fr 1fr 1fr", columnGap: { xs: 1.5, sm: 4 }, maxWidth: 640 }}>
          <Fact name="Original key" value={keyName(chart.key)} />
          <Fact name="Capo" value={chart.capo ? `Fret ${chart.capo}` : "None"} />
          <Fact name="Tempo" value={`${Math.round(chart.bpm)} BPM`} />
          <Fact name="Feel" value={`${chart.beatsPerBar}/4${chart.subdivision === 3 ? " triplet" : ""}`} />
        </Box>
        <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
          Most likely played {chart.capo ? `with a capo on fret ${chart.capo}` : "without a capo"}, using {shapesKey} shapes.
        </Typography>
      </Box>

      <Box sx={{ bgcolor: STAGE.back, borderRadius: 1, overflow: "hidden", position: "relative" }}>
        <canvas ref={canvas} aria-label="Scrolling chart" style={{ display: "block", width: "100%", height: "min(300px, 42vh)" }} />
        {!engine && !error && <LinearProgress sx={{ position: "absolute", inset: "auto 0 0" }} aria-label="Loading the jam track" />}
      </Box>

      <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
        <Fab color="primary" aria-label={playing ? "Pause" : "Play"} disabled={!engine} onClick={() => (playing ? stop() : void play())}>
          {playing ? <Pause /> : <PlayArrow />}
        </Fab>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Slider size="small" aria-label="Position in song" min={0} max={chart.duration} step={0.1} value={Math.min(chart.duration, Math.max(0, hud.t))}
            getAriaValueText={clock} onChange={(_, v) => seek(v as number)} sx={{ py: 1 }} />
          <Stack direction="row" sx={{ justifyContent: "space-between", fontVariantNumeric: "tabular-nums" }}>
            <Typography variant="body2">{clock(hud.t)} / {clock(chart.duration)}</Typography>
            <Typography variant="body2" color="textSecondary">
              {hud.ready ? "Get ready…" : pos.bar ? `Bar ${pos.bar}, beat ${pos.beat}` : "Before bar 1"}{s.rate !== 1 && !hud.ready ? `, ${clock(left)} left` : ""}
            </Typography>
          </Stack>
        </Box>
      </Stack>

      <Card variant="outlined"><CardContent>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
          <Typography variant="h2">Speed</Typography>
          <Button size="small" startIcon={<Restore />} disabled={!changed} onClick={reset}>Original settings</Button>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 1 }}>
          <IconButton aria-label="One BPM slower" onClick={() => setRate(rateForBpm(bpm - 1, chart.bpm))}><Remove /></IconButton>
          <Box sx={{ textAlign: "center", minWidth: 96, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
            <Typography noWrap sx={{ fontSize: "1.35rem", fontWeight: 700, lineHeight: 1.1 }}>{bpm} BPM</Typography>
            <Typography variant="body2" color="textSecondary">{Math.round(s.rate * 100)}%</Typography>
          </Box>
          <IconButton aria-label="One BPM faster" onClick={() => setRate(rateForBpm(bpm + 1, chart.bpm))}><Add /></IconButton>
          <Slider aria-label="Speed" min={MIN_RATE * 100} max={MAX_RATE * 100} step={1} value={Math.round(s.rate * 100)} marks={[{ value: 100, label: "Original" }]}
            onChange={(_, v) => setRate((v as number) / 100)} sx={{ mx: 1 }} />
        </Stack>
        <ToggleButtonGroup exclusive fullWidth color="primary" size="small" value={s.mode} aria-label="What to play" sx={{ mt: 2 }}
          onChange={(_, m: Mode | null) => { if (m) { setResult(null); change({ mode: m }); } }}>
          <ToggleButton value="simple">One per beat</ToggleButton><ToggleButton value="pattern">Full strumming</ToggleButton><ToggleButton value="tab">Tab (beta)</ToggleButton>
        </ToggleButtonGroup>
        <Stack direction="row" sx={{ flexWrap: "wrap", columnGap: 2, mt: 1 }}>
          <Toggle label="Metronome" on={s.click} set={click => change({ click })} />
          <Toggle label="Count me in" on={s.countIn} set={countIn => change({ countIn })} />
          <Toggle label="Loop bars" on={s.loop} set={loop => change({ loop, bars: loop && !s.loop && pos.bar ? [pos.bar, Math.min(chart.bars.length, pos.bar + 3)] : s.bars })} />
        </Stack>
        {s.loop && <Box sx={{ px: 1 }}>
          <Typography variant="body2" color="textSecondary">Bars {bars[0]} to {bars[1]}</Typography>
          <Slider size="small" min={1} max={chart.bars.length} value={bars} valueLabelDisplay="auto" getAriaLabel={i => (i ? "Last bar" : "First bar")}
            onChange={(_, v) => change({ bars: v as [number, number] })} />
        </Box>}
      </CardContent></Card>

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "repeat(3, minmax(0, 1fr))" }, alignItems: "start" }}>
        <Section title="Chords">
          <Stack direction="row" spacing={2} sx={{ alignItems: "end" }}>
            {now && <ChordBox chord={shapeFor(now, setup)} note={`Now${setup.capo ? ` (sounds ${soundingName(withCapo(now, -setup.shift), chart.key)})` : ""}`} width={128} />}
            {next && <ChordBox chord={shapeFor(next, setup)} note="Next" width={92} />}
          </Stack>
          <FormControl size="small" fullWidth sx={{ mt: 2 }}>
            <InputLabel id="capo">Your capo</InputLabel>
            <Select labelId="capo" label="Your capo" value={s.capo} onChange={e => change({ capo: Number(e.target.value) })}>
              {Array.from({ length: 8 }, (_, i) => <MenuItem key={i} value={i}>{i ? `Fret ${i}` : "No capo"}{i === chart.capo ? " (original)" : ""}</MenuItem>)}
            </Select>
          </FormControl>
          {s.capo !== chart.capo && <Toggle label="Keep the same shapes and shift the song" on={s.keepShapes} set={keepShapes => change({ keepShapes })} />}
          {Math.abs(chart.tuningCents) >= 8 && <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
            The record is {Math.abs(chart.tuningCents)} cents {chart.tuningCents < 0 ? "flat" : "sharp"}. The jam track is corrected, so tune your guitar as usual.
          </Typography>}
        </Section>

        <Section title="Strumming, one bar"><Pattern chart={chart} />
          <Typography variant="h2" sx={{ mt: 2, mb: 1 }}>Mix</Typography>
          <Volume label="Guitar" value={s.guitar} set={guitar => change({ guitar })} disabled={draft} />
          <Volume label="Everything else" value={s.backing} set={backing => change({ backing })} />
        </Section>

        <Section title="Your playing">
          <Toggle label="Score my playing" on={!!mic} set={on => void listen(on)} />
          {micNote && <Alert severity="error" sx={{ my: 1 }}>{micNote}</Alert>}
          {mic ? <>
            <LinearProgress variant="determinate" value={hud.level * 100} aria-label="Microphone level" sx={{ my: 1, height: 8, borderRadius: 1, "& .MuiLinearProgress-bar": { transition: "none" } }} />
            <Typography variant="body2" sx={{ mt: 1 }}>Mic sensitivity</Typography>
            <Slider size="small" min={0} max={1} step={0.05} defaultValue={mic.detector.sensitivity} aria-label="Mic sensitivity" onChange={(_, v) => { mic.detector.sensitivity = v as number; }} />
            <Button size="small" variant="outlined" onClick={() => { stop(); setCalibrate(true); }}>Set up timing</Button>
            <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
              {latency === null ? "Timing is not set up yet, so scores may read early or late." : `Sound delay: ${Math.round(latency * 1000)} ms`}
            </Typography>
          </> : <Typography variant="body2" color="textSecondary">Uses your microphone. Wear wired headphones so it hears your guitar and not the song.</Typography>}
          {result && <Score {...result} mode={s.mode} />}
        </Section>
      </Box>

      {!draft && <Corrections song={song} chart={chart} before={stop} />}
      {calibrate && engine && <Calibrate engine={engine} heard={calibrating} onClose={() => setCalibrate(false)}
        onDone={v => { localStorage.setItem("latency", String(v)); setLatency(v); }} />}
    </Stack>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <Box sx={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
      <Typography component="dt" variant="caption" color="textSecondary" noWrap>{name}</Typography>
      <Typography component="dd" variant="h2" sx={{ m: 0, lineHeight: 1.25 }}>{value}</Typography>
    </Box>
  );
}
function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return <FormControlLabel label={label} control={<Switch checked={on} onChange={(_, v) => set(v)} />} />;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <Card variant="outlined"><CardContent><Typography variant="h2" sx={{ mb: 1 }}>{title}</Typography>{children}</CardContent></Card>;
}
function Volume({ label, value, set, disabled }: { label: string; value: number; set: (v: number) => void; disabled?: boolean }) {
  return (
    <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
      <Typography variant="body2" color={disabled ? "textDisabled" : "textPrimary"} sx={{ width: 110, flexShrink: 0 }}>{label}</Typography>
      <Slider size="small" min={0} max={1} step={0.01} value={value} disabled={disabled} aria-label={`${label} volume`} onChange={(_, v) => set(v as number)} />
    </Stack>
  );
}
function Pattern({ chart }: { chart: Chart }) {
  const sub = chart.subdivision, names = { 2: ["", "&"], 3: ["", "&", "a"], 4: ["", "e", "&", "a"] }[sub]!;
  return (
    <Box sx={{ display: "flex" }}>
      {chart.pattern.map((p, i) => (
        <Box key={i} sx={{ flex: 1, textAlign: "center", borderLeft: 1, borderColor: i % sub ? "transparent" : "divider" }}>
          <Box sx={{ fontSize: "1.3rem", fontWeight: 700, lineHeight: 1.4, opacity: p.accent ? 0.45 + 0.55 * p.accent : 1 }}>{p.accent ? (p.dir === "D" ? "↓" : "↑") : "\u00a0"}</Box>
          <Typography variant="caption" color="textSecondary">{i % sub ? names[i % sub] : 1 + i / sub}</Typography>
        </Box>
      ))}
    </Box>
  );
}
function Score({ title, summary: r, mode }: { title: string; summary: Summary; mode: Mode }) {
  const ms = Math.round(Math.abs(r.bias) * 1000);
  const cell = (n: number, what: string, good = false) => <Typography key={what} variant="body2" color={n && !good ? "error" : good ? "success" : "textSecondary"}>{n} {what}</Typography>;
  return (
    <Box id="score" sx={{ borderTop: 1, borderColor: "divider", mt: 2, pt: 2 }}>
      <Typography variant="body2" color="textSecondary">{title}</Typography>
      <Typography sx={{ fontSize: "2.2rem", fontWeight: 700, lineHeight: 1.1 }}>{r.score}%</Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", my: 1 }}>
        {cell(r.inTime, "in time", true)}{cell(r.rushed, "rushed")}{cell(r.dragged, "dragged")}{cell(r.missed, "missed")}
        {cell(r.wrong, `wrong ${mode === "tab" ? "note" : "chord"}${r.wrong === 1 ? "" : "s"}`)}{cell(r.extra, "extra")}
      </Box>
      <Typography variant="body2">
        {ms < 15 ? "Your timing is centred on the beat." : `You play about ${ms} ms ${r.bias < 0 ? "ahead of" : "behind"} the beat.`}
        {r.trouble.length > 0 && ` Practise ${r.trouble.slice(0, 2).join(" and ")}: that's where most misses are.`}
      </Typography>
    </Box>
  );
}

function Corrections({ song, chart, before }: { song: Song; chart: Chart; before: () => void }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState("");
  const { bpmScale, downbeatShift } = chart.corrections;
  const fix = async (p: Partial<Chart["corrections"]>) => {
    before(); setBusy(true); setNote("");
    try { await correct(song, { bpmScale, downbeatShift, ...p }); } catch (e) { setNote(e instanceof Error ? e.message : "That did not work."); }
    setBusy(false);
  };
  return (
    <Section title="Does the beat feel wrong?">
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
        <Button variant="outlined" disabled={busy || bpmScale <= 0.25} onClick={() => void fix({ bpmScale: bpmScale / 2 })}>Count half as fast</Button>
        <Button variant="outlined" disabled={busy || bpmScale >= 4} onClick={() => void fix({ bpmScale: bpmScale * 2 })}>Count twice as fast</Button>
        <Button variant="outlined" disabled={busy} onClick={() => void fix({ downbeatShift: (downbeatShift + 1) % chart.beatsPerBar })}>Move bar 1 by one beat</Button>
      </Stack>
      {busy && <><LinearProgress sx={{ mt: 2 }} /><Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>Counting the whole song again. On a phone this can take up to a minute.</Typography></>}
      {note && <Alert severity="error" sx={{ mt: 2 }}>{note}</Alert>}
    </Section>
  );
}

const CLICKS = 12, GAP = 0.6;
/** Middle of the strum-minus-click gaps, or why it could not be measured. */
export function measureDelay(clicks: number[], heard: number[]): number | "few" | "uneven" {
  const d = clicks.flatMap(c => {
    const near = heard.map(h => h - c).filter(x => x > -0.15 && x < 0.4);
    return near.length ? [near.reduce((a, b) => (Math.abs(a - 0.08) < Math.abs(b - 0.08) ? a : b))] : [];
  }).sort((a, b) => a - b);
  if (d.length < 6) return "few";
  const mid = d[d.length >> 1], spread = d.map(x => Math.abs(x - mid)).sort((a, b) => a - b)[d.length >> 1];
  return spread > 0.04 ? "uneven" : Math.max(0, mid);
}
function Calibrate({ engine, heard, onClose, onDone }: { engine: Engine; heard: { current: number[] | null }; onClose: () => void; onDone: (v: number) => void }) {
  const [text, setText] = useState(`You will hear ${CLICKS} clicks. Mute the strings with your fretting hand and strum once on each click.`), [busy, setBusy] = useState(false);
  useEffect(() => () => { heard.current = null; }, [heard]);
  const run = async () => {
    await audio().resume();
    const t0 = audio().currentTime + GAP, clicks = Array.from({ length: CLICKS }, (_, i) => t0 + i * GAP), mine: number[] = (heard.current = []);
    clicks.forEach(c => engine.beep(c, 1200));
    setBusy(true); setText("Strum on every click…");
    await new Promise(r => setTimeout(r, GAP * (CLICKS + 1) * 1000 + 400));
    if (heard.current !== mine) return;
    heard.current = null; setBusy(false);
    // The first two clicks are for finding the tempo.
    const v = measureDelay(clicks.slice(2), mine);
    if (v === "few") setText("Too few strums were heard. Play a little louder or raise the mic sensitivity, then try again.");
    else if (v === "uneven") setText("The strums were too uneven to measure. Try again, aiming for each click.");
    else { onDone(v); setText("Done. Timing is set up for this device and these headphones."); }
  };
  return (
    <Dialog open onClose={onClose}>
      <DialogTitle>Set up timing</DialogTitle>
      <DialogContent><DialogContentText role="status">{text}</DialogContentText></DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button><Button variant="contained" disabled={busy} onClick={() => void run()}>Start clicks</Button></DialogActions>
    </Dialog>
  );
}
