export interface Separated { harmonic: Int16Array; bass: Int16Array; drums: Int16Array }

/** Splits a song (44.1 kHz stereo) on the CPU, in a worker of its own. */
export async function separate(mix: Int16Array<ArrayBuffer>, models: string, progress: (f: number) => void): Promise<Separated> {
  const w = new Worker(new URL("./separate.worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<Separated>((resolve, reject) => {
      w.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.progress !== undefined) progress(data.progress);
        else resolve(data);
      };
      w.onerror = () => reject(new Error("The instruments could not be separated."));
      w.postMessage({ models, mix }, [mix.buffer]);
    });
  } finally { w.terminate(); } // gives its memory back at once
}
