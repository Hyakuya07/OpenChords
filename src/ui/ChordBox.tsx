import { useTheme } from "@mui/material/styles";
import { Box, Typography } from "@mui/material";
import { shape, shapeName, type Chord } from "../analysis/music";

/** A chord diagram, low E on the left. */
export function ChordBox({ chord, note, width }: { chord: Chord; note: string; width: number }) {
  const { vars } = useTheme(), ink = vars!.palette.text.primary, line = vars!.palette.text.disabled;
  const frets = shape(chord), used = frets.filter(f => f > 0), base = Math.max(0, ...used) > 4 ? Math.min(...used) : 1;
  const L = 22, T = 20, dx = 14, dy = 17;
  return (
    <Box sx={{ textAlign: "center" }}>
      <Typography variant="caption" color="textSecondary">{note}</Typography>
      <svg viewBox="0 0 104 94" width={width} fontSize={11} fill={ink} role="img" style={{ display: "block" }}
        aria-label={`${shapeName(chord)}: ${frets.map(f => (f < 0 ? "x" : f)).join(" ")}`}>
        {frets.map((_, i) => <path key={i} d={`M${L + i * dx} ${T}v${dy * 4}`} stroke={line} />)}
        {[0, 1, 2, 3, 4].map(i => <path key={i} d={`M${L} ${T + i * dy}h${dx * 5}`} stroke={line} />)}
        {base === 1 ? <path d={`M${L - 1} ${T}h${dx * 5 + 2}`} stroke={ink} strokeWidth={4} />
          : <text x={L - 7} y={T + dy * 0.7} textAnchor="end">{base}</text>}
        {frets.map((f, i) => f > 0
          ? <circle key={i} cx={L + i * dx} cy={T + (f - base + 0.5) * dy} r={5.4} fill={vars!.palette.primary.main} />
          : <text key={i} x={L + i * dx} y={13} textAnchor="middle">{f < 0 ? "×" : "○"}</text>)}
      </svg>
      <Typography sx={{ fontWeight: 700, fontSize: width > 110 ? "1.4rem" : "1rem" }}>{shapeName(chord)}</Typography>
    </Box>
  );
}
