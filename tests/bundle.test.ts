import { expect, test } from "vitest";
import { KINDS, pack, unpack } from "../src/bundle";
import type { FileKind, Song } from "../src/store";

const song = { id: "0123456789abcdef", title: "Söng", added: 1, status: "ready", chart: { version: 2, bpm: 100 } } as unknown as Song;
const files = Object.fromEntries(KINDS.map((k, i) => [k, new Blob([new Uint8Array(1000 * i + 7).fill(i)], { type: i ? "" : "audio/mpeg" })])) as Record<FileKind, Blob>;

test("a song survives the trip to the phone unchanged", async () => {
  const back = await unpack(pack(song, files));
  expect(back.song).toEqual({ id: song.id, title: song.title, chart: song.chart });
  for (const k of KINDS) {
    expect(new Uint8Array(await back.files[k].arrayBuffer())).toEqual(new Uint8Array(await files[k].arrayBuffer()));
    expect(back.files[k].type).toBe(files[k].type);
  }
});

test("songs saved under the app's first name still load", async () => {
  const old = new Blob(["GTRGUIDE", pack(song, files).slice(8)]);
  expect((await unpack(old)).song.id).toBe(song.id);
});

test("other files, partial copies and other versions are refused", async () => {
  const whole = pack(song, files);
  await expect(unpack(new Blob(["ID3 some mp3 data"]))).rejects.toThrow("not an OpenChords song");
  await expect(unpack(new Blob([]))).rejects.toThrow("not an OpenChords song");
  for (const n of [9, 40, whole.size - 1]) await expect(unpack(whole.slice(0, n))).rejects.toThrow("incomplete");
  await expect(unpack(pack({ ...song, id: "../../x" }, files))).rejects.toThrow("incomplete");
  await expect(unpack(pack({ ...song, chart: { version: 3 } } as unknown as Song, files))).rejects.toThrow("different version");
});
