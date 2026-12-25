import { Box, Typography } from "@mui/material";

/** An open sound hole with a finger on the string. Same drawing as public/icon.svg. */
export function Mark({ size }: { size: number }) {
  return (
    <svg viewBox="20 20 72 68" width={size} height={size * (68 / 72)} fill="none" strokeLinecap="round" aria-hidden style={{ flexShrink: 0 }}>
      <path d="M44 37v34M54 34v40M64 37v34" stroke="currentColor" strokeWidth={3} opacity={0.45} />
      <path d="M76.4 36.5A28.5 28.5 0 1 0 76.4 71.5" stroke="currentColor" strokeWidth={9} />
      <circle cx={80.5} cy={54} r={7.5} fill="#ffb84d" />
    </svg>
  );
}

export function Logo() {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, flex: 1, minWidth: 0 }}>
      <Mark size={36} />
      <Typography variant="h1" noWrap>OpenChords</Typography>
    </Box>
  );
}
