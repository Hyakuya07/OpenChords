import { useEffect, useRef, useState } from "react";
import Close from "@mui/icons-material/Close";
import { Alert, Box, Drawer, IconButton, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { TUNING, noteName } from "../analysis/music";
import { audio } from "../audio/engine";
import { pitch } from "../audio/hearing";
import { Listener, micError } from "../audio/listener";

const NAMES = ["Low E", "A", "D", "G", "B", "High E"];
const IN_TUNE = 5; // cents

/** Which string is being played: the locked one, or the nearest. */
export function reading(midi: number, locked: number | null): { string: number; cents: number } {
  const string = locked ?? TUNING.reduce((b, m, i) => (Math.abs(m - midi) < Math.abs(TUNING[b] - midi) ? i : b), 0);
  return { string, cents: 100 * (midi - TUNING[string]) };
}

export function Tuner({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: 340, maxWidth: "100vw", p: 2, pt: "calc(16px + env(safe-area-inset-top))" } } }}>
      <Stack direction="row" sx={{ alignItems: "center", mb: 2 }}>
        <Typography variant="h1" component="h2" sx={{ flex: 1 }}>Tuner</Typography>
        <IconButton aria-label="Close tuner" onClick={onClose}><Close /></IconButton>
      </Stack>
      {open && <Panel />}
    </Drawer>
  );
}

function Panel() {
  const [locked, setLocked] = useState<number | null>(null), [midi, setMidi] = useState<number | null>(null), [error, setError] = useState("");
  const quietUntil = useRef(0);
  useEffect(() => {
    const mic = new Listener(), seen: number[] = [];
    let timer = 0, heard = 0, gone = false;
    mic.start().then(() => {
      if (gone) return mic.stop();
      timer = window.setInterval(() => {
        const now = performance.now();
        if (now < quietUntil.current) return; // our own reference tone
        const p = mic.level > 0.003 ? pitch(mic.recent(6144), audio().sampleRate, 55, 700, 0.8) : null;
        if (p === null) { if (now - heard > 1500) { seen.length = 0; setMidi(null); } return; }
        heard = now;
        // A new string starts fresh; otherwise the median steadies the needle.
        if (seen.length && Math.abs(seen[seen.length - 1] - p) > 1) seen.length = 0;
        seen.push(p);
        if (seen.length > 7) seen.shift();
        if (seen.length >= 2) setMidi([...seen].sort((a, b) => a - b)[seen.length >> 1]);
      }, 70);
    }, e => setError(micError(e)));
    return () => { gone = true; clearInterval(timer); mic.stop(); };
  }, []);

  const tone = (s: number) => {
    const ctx = audio(), o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
    void ctx.resume();
    o.type = "triangle"; o.frequency.value = 440 * 2 ** ((TUNING[s] - 69) / 12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 1.5);
    quietUntil.current = performance.now() + 1500;
    setMidi(null);
  };
  const r = midi === null ? null : reading(midi, locked), good = r !== null && Math.abs(r.cents) <= IN_TUNE;
  const advice = !r ? "Pluck a string" : good ? "In tune" : `${Math.round(Math.abs(r.cents))} cents ${r.cents < 0 ? "flat: tighten" : "sharp: loosen"}`;
  if (error) return <Alert severity="error">{error}</Alert>;
  return (
    <Stack spacing={3}>
      <Box sx={{ textAlign: "center" }} role="status">
        <Typography sx={{ fontSize: "4.5rem", fontWeight: 700, lineHeight: 1.1, color: good ? "success.main" : "text.primary" }}>
          {r ? noteName(TUNING[r.string]) : "–"}
        </Typography>
        <Typography color="textSecondary">{r ? `${NAMES[r.string]} string` : " "}</Typography>
        <Box sx={{ position: "relative", height: 44, my: 2, borderRadius: 1, bgcolor: "action.hover" }}>
          <Box sx={{ position: "absolute", inset: "0 auto 0 50%", width: `${IN_TUNE * 2}%`, ml: `-${IN_TUNE}%`, bgcolor: "success.main", opacity: 0.25 }} />
          {r && <Box sx={{ position: "absolute", top: 4, bottom: 4, width: 4, ml: "-2px", borderRadius: 1, transition: "left 90ms linear",
            left: `${50 + Math.max(-49, Math.min(49, r.cents))}%`, bgcolor: good ? "success.main" : "error.main" }} />}
        </Box>
        <Typography sx={{ fontWeight: 600, color: good ? "success.main" : "text.primary" }}>{advice}</Typography>
      </Box>
      <Box>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
          {locked === null ? "Strings are recognised automatically. Tap one to hear it and tune only that string." : `Tuning only ${NAMES[locked]}. Tap it again for automatic.`}
        </Typography>
        <ToggleButtonGroup exclusive fullWidth color="primary" value={locked} aria-label="String"
          onChange={(_, s: number | null) => { setLocked(s); setMidi(null); if (s !== null) tone(s); }}>
          {TUNING.map((m, i) => <ToggleButton key={m} value={i} aria-label={NAMES[i]}>{i === 0 ? "E" : i === 5 ? "e" : NAMES[i]}</ToggleButton>)}
        </ToggleButtonGroup>
      </Box>
      <Typography variant="body2" color="textSecondary">Standard tuning, A = 440 Hz. Take your capo off to tune.</Typography>
    </Stack>
  );
}
