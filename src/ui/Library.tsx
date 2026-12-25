import { useRef, useState } from "react";
import Add from "@mui/icons-material/Add";
import Delete from "@mui/icons-material/DeleteOutlined";
import Download from "@mui/icons-material/Download";
import FolderOpen from "@mui/icons-material/FolderOpen";
import { Box, Button, Card, CardActionArea, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, LinearProgress, Stack, Typography } from "@mui/material";
import { keyName } from "../analysis/music";
import { EXTENSION } from "../bundle";
import { addSong, loadSongs, removeSong, retry, saveForPhone, useLibrary, type Work } from "../library";
import { isPhone } from "../native";
import type { Song } from "../store";

/** Song files are loaded; on a computer, anything else is a recording to work out. */
function take(list: FileList | null) {
  const files = [...(list ?? [])], ready = files.filter(f => isPhone || f.name.endsWith(EXTENSION));
  if (ready.length) void loadSongs(ready);
  for (const f of files) if (!ready.includes(f)) void addSong(f);
}

export function Library() {
  const { songs, work, loading } = useLibrary(), input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false);
  const [doomed, setDoomed] = useState<Song | null>(null);
  return (
    <Box onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      sx={{ outline: over ? "3px dashed" : "none", outlineColor: "primary.main", outlineOffset: 8, borderRadius: 1 }}>
      <Typography color="textSecondary" sx={{ maxWidth: "36rem", mb: 2 }}>
        {isPhone ? `Load songs you prepared with Guitar Guide on your computer: use "Save for phone" there, copy the ${EXTENSION} files to this phone, then choose them here.`
          : "Add a song you love. You get its chords, strumming and tab, and a jam track that listens to you play. Everything stays on this device."}
      </Typography>
      <input ref={input} hidden multiple type="file" accept={isPhone ? undefined : `audio/*,.mp3,.m4a,.wav,.flac,.ogg,${EXTENSION}`}
        onChange={e => { take(e.target.files); e.target.value = ""; }} />
      <Button variant="contained" size="large" startIcon={isPhone ? <FolderOpen /> : <Add />} disabled={!!loading} onClick={() => input.current?.click()}>
        {isPhone ? "Load songs" : "Add songs"}
      </Button>
      {loading && <Box sx={{ mt: 2 }}><Typography variant="body2" color="textSecondary">Loading {loading}</Typography><LinearProgress sx={{ mt: 0.5 }} /></Box>}
      <Stack spacing={1.5} sx={{ mt: 3 }}>
        {songs?.map(s => <Row key={s.id} song={s} work={work?.id === s.id ? work : null} onDelete={() => setDoomed(s)} />)}
      </Stack>
      <Dialog open={!!doomed} onClose={() => setDoomed(null)}>
        <DialogTitle>Delete this song?</DialogTitle>
        <DialogContent><DialogContentText>"{doomed?.title}" and its jam track will be removed from this device.</DialogContentText></DialogContent>
        <DialogActions>
          <Button onClick={() => setDoomed(null)}>Keep it</Button>
          <Button color="error" onClick={() => { if (doomed) void removeSong(doomed.id); setDoomed(null); }}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function Row({ song, work, onDelete }: { song: Song; work: Work | null; onDelete: () => void }) {
  const c = song.chart;
  const body = (
    <Box sx={{ p: 2, minWidth: 0 }}>
      <Typography variant="h2" component="h2" sx={{ overflowWrap: "anywhere" }}>{song.title}</Typography>
      {c && <Typography color="textSecondary" variant="body2">{keyName(c.key)}, {c.capo ? `capo ${c.capo}` : "no capo"}, {Math.round(c.bpm)} BPM</Typography>}
      {song.status === "failed" && <Typography color="error" variant="body2">{song.error}</Typography>}
      {song.status === "draft" && <Chip size="small" label="Draft chart, ready to play" sx={{ mt: 1 }} />}
      {song.status !== "ready" && song.status !== "failed" && (
        <Box sx={{ mt: 1 }}>
          <Typography variant="body2" color="textSecondary">
            {work ? `${work.stage}${work.progress ? ` ${Math.round(work.progress * 100)}%` : ""}` : "Waiting for its turn"}
          </Typography>
          {work && <LinearProgress variant={work.progress ? "determinate" : "indeterminate"} value={(work.progress ?? 0) * 100} sx={{ mt: 0.5 }} />}
        </Box>
      )}
    </Box>
  );
  return (
    <Card variant="outlined" sx={{ display: "flex", alignItems: "center" }}>
      {c ? <CardActionArea href={`#/song/${song.id}`} sx={{ flex: 1, minWidth: 0 }}>{body}</CardActionArea> : <Box sx={{ flex: 1, minWidth: 0 }}>{body}</Box>}
      {song.status === "failed" && <Button onClick={() => void retry(song)}>Try again</Button>}
      {song.status === "ready" && !isPhone && <Button startIcon={<Download />} onClick={() => void saveForPhone(song)} sx={{ flexShrink: 0 }}>Save for phone</Button>}
      <IconButton aria-label={`Delete ${song.title}`} onClick={onDelete} disabled={!!work} sx={{ m: 1 }}><Delete /></IconButton>
    </Card>
  );
}
