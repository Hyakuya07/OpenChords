#!/usr/bin/env bash
# Fetches the separation model (136 MB), pinned and checked. btc.onnx is in git.
set -euo pipefail
cd "$(dirname "$0")/.."
out=public/models/htdemucs_6s.onnx
sum=7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869
url=https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/49df9b6989cf2150840ea65b0bef77a2e471b678/htdemucs_6s_fp16weights.onnx
if ! echo "$sum  $out" | sha256sum -c --status 2>/dev/null; then
  curl -fL --retry 3 -o "$out.part" "$url"
  echo "$sum  $out.part" | sha256sum -c
  mv "$out.part" "$out"
fi
echo "Models are ready."
