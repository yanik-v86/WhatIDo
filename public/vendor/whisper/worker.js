'use strict';
/* Whisper (tiny) worker — in-browser speech-to-text via transformers.js + ONNX.
   transformers.js is served locally; the whisper-tiny model and the onnxruntime
   WASM runtime are served by this site from /api/stt-models/* (the server
   downloads them in advance into stt-models/). Single-threaded so no extra
   worker/blob is spawned. */

import { pipeline, env } from '/vendor/whisper/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/api/stt-models/whisper/';
if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = '/api/stt-models/ort/';
}

let transcriber = null;

self.addEventListener('message', async ev => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      transcriber = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', { quantized: true });
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'transcribe') {
      const out = await transcriber(m.pcm, {
        language: 'russian',
        task: 'transcribe',
        return_timestamps: false,
      });
      self.postMessage({ type: 'result', text: (out && out.text) || '' });
    }
  } catch (err) {
    self.postMessage({ type: 'error', text: String((err && err.message) || err) });
  }
});