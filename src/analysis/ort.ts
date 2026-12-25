import { InferenceSession, Tensor, env } from "onnxruntime-web/wasm";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import mjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";

// The loader has to stay its own file: helper threads start from it.
const abs = (u: string) => new URL(u, self.location.href).href;
env.wasm.wasmPaths = { mjs: abs(mjs), wasm: abs(wasm) };
// Threads need a cross-origin-isolated page; see the headers in vite.config.ts.
env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency >> 1) - 1)) : 1;

export async function loadModel(url: string, options: InferenceSession.SessionOptions = {}): Promise<InferenceSession> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("A model file is missing from this build.");
  return InferenceSession.create(new Uint8Array(await r.arrayBuffer()), { executionProviders: ["wasm"], ...options });
}
export { Tensor };
