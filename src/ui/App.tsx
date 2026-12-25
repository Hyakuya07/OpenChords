import { useEffect, useState } from "react";
import ArrowBack from "@mui/icons-material/ArrowBack";
import Tune from "@mui/icons-material/GraphicEq";
import { Alert, AppBar, Box, Button, Container, CssBaseline, IconButton, Snackbar, ThemeProvider, Toolbar, Typography } from "@mui/material";
import { clearError, useLibrary } from "../library";
import { Library } from "./Library";
import { Logo } from "./Logo";
import { Player } from "./Player";
import { Tuner } from "./Tuner";
import { theme } from "./theme";

const route = () => location.hash.match(/^#\/song\/([0-9a-f]{16})$/)?.[1] ?? null;

export function App() {
  const { songs, error } = useLibrary();
  const [id, setId] = useState(route);
  const [tuner, setTuner] = useState(false);
  useEffect(() => {
    const f = () => setId(route());
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  useEffect(() => {
    // Android's back button: true if there was something to close here.
    Object.assign(window, { openChordsBack: () => {
      const open = [...document.querySelectorAll(".MuiModal-root")].pop();
      if (open) (open.contains(document.activeElement) ? document.activeElement! : open).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      else if (route()) location.hash = "";
      else return false;
      return true;
    } });
  }, []);
  const song = songs?.find(s => s.id === id && s.chart);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AppBar position="sticky" color="default" elevation={0}
        sx={{ borderBottom: 1, borderColor: "divider", bgcolor: "background.paper", pt: "env(safe-area-inset-top)" }}>
        <Toolbar>
          {song && <IconButton edge="start" aria-label="All songs" onClick={() => { location.hash = ""; }} sx={{ mr: 1 }}><ArrowBack /></IconButton>}
          {song ? <Typography variant="h1" noWrap sx={{ flex: 1, fontSize: "1.25rem" }}>{song.title}</Typography> : <Logo />}
          <Button startIcon={<Tune />} onClick={() => setTuner(true)}>Tuner</Button>
        </Toolbar>
      </AppBar>
      <Box component="main" sx={{ pb: "calc(32px + env(safe-area-inset-bottom))" }}>
        <Container maxWidth="lg" sx={{ pt: 2 }}>
          {song ? <Player key={`${song.id}/${song.status === "ready"}`} song={song} silenced={tuner} /> : <Library />}
        </Container>
      </Box>
      <Tuner open={tuner} onClose={() => setTuner(false)} />
      <Snackbar open={!!error} onClose={(_, why) => { if (why !== "clickaway") clearError(); }} autoHideDuration={8000}>
        <Alert severity="error" variant="filled" onClose={clearError}>{error}</Alert>
      </Snackbar>
    </ThemeProvider>
  );
}
