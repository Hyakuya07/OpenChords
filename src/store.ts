// Everything about a song lives in this app's private IndexedDB. Nothing is
// ever uploaded.
import type { Chart } from "./analysis/chart";

export interface Song {
  id: string;
  title: string;
  added: number;
  /** new: no chart yet. draft: playable from the full mix. ready: separated. */
  status: "new" | "draft" | "ready" | "failed";
  error?: string;
  /** Times work on this song began without ending, i.e. the page was closed or ran out of memory. */
  tries?: number;
  chart?: Chart;
}
/** source: the added file. guitar: s16 stereo 44.1 kHz. bass, drums: s16 mono 22.05 kHz. posteriors: f32. */
export type FileKind = "source" | "guitar" | "bass" | "drums" | "posteriors";

const open = new Promise<IDBDatabase>((resolve, reject) => {
  // The app's first name. Changing it would hide everyone's songs.
  const r = indexedDB.open("guitar-guide", 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore("songs", { keyPath: "id" });
    r.result.createObjectStore("files");
  };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function tx<T>(stores: string[], mode: IDBTransactionMode, run: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const t = (await open).transaction(stores, mode);
  return new Promise((resolve, reject) => {
    const r = run(t);
    t.oncomplete = () => resolve((r ? r.result : undefined) as T);
    t.onabort = t.onerror = () => reject(t.error?.name === "QuotaExceededError"
      ? new Error("There is not enough free storage for this song. Delete a song or free up space.") : t.error);
  });
}

export const allSongs = async () =>
  (await tx<Song[]>(["songs"], "readonly", t => t.objectStore("songs").getAll())).sort((a, b) => b.added - a.added);
export const getSong = (id: string) => tx<Song | undefined>(["songs"], "readonly", t => t.objectStore("songs").get(id));
export const putSong = (s: Song) => tx<unknown>(["songs"], "readwrite", t => { t.objectStore("songs").put(s); });
export const getFile = (id: string, kind: FileKind) =>
  tx<Blob | undefined>(["files"], "readonly", t => t.objectStore("files").get(`${id}/${kind}`));
export const putFiles = (id: string, files: Partial<Record<FileKind, Blob>>) =>
  tx<unknown>(["files"], "readwrite", t => { for (const [k, b] of Object.entries(files)) t.objectStore("files").put(b, `${id}/${k}`); });
export const deleteSong = (id: string) => tx<unknown>(["songs", "files"], "readwrite", t => {
  t.objectStore("songs").delete(id);
  t.objectStore("files").delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
});
