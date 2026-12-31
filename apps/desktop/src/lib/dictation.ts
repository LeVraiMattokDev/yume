import { isTauri } from "./connection.ts";
import { preferences } from "./preferences.ts";

/**
 * Dictation: the microphone is recorded here, the speech is turned into text by whisper.cpp in the
 * desktop app (nothing leaves the computer). Whisper wants 16 kHz mono samples.
 */

export const SAMPLE_RATE = 16_000;
const MODEL_KEY = "yume.dictation.model";

export type DictationModel = "base" | "small";
export interface ModelInfo {
  id: DictationModel;
  megabytes: number;
  installed: boolean;
}

export const dictationAvailable = () => isTauri() && typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

export function savedModel(): DictationModel {
  return preferences.getItem(MODEL_KEY) === "small" ? "small" : "base";
}

export function saveModel(model: DictationModel) {
  preferences.setItem(MODEL_KEY, model);
}

async function core() {
  return import("@tauri-apps/api/core");
}

export async function listModels(): Promise<ModelInfo[]> {
  return (await core()).invoke<ModelInfo[]>("dictation_models");
}

/** Downloads under way: closing the window that started one does not stop it. */
const downloads = new Map<DictationModel, Promise<void>>();

export const downloading = (model: DictationModel) => downloads.has(model);

/** Downloads a model, or follows its download already under way; `onProgress` gets 0 to 1. */
export async function downloadModel(model: DictationModel, onProgress: (fraction: number) => void): Promise<void> {
  const [{ invoke }, { listen }] = await Promise.all([core(), import("@tauri-apps/api/event")]);
  const stop = await listen<{ model: string; received: number; total: number }>("dictation-progress", (e) => {
    if (e.payload.model === model && e.payload.total > 0) onProgress(e.payload.received / e.payload.total);
  });
  try {
    const download = downloads.get(model) ?? invoke<void>("dictation_download", { model }).finally(() => downloads.delete(model));
    downloads.set(model, download);
    await download;
  } finally {
    stop();
  }
}

export async function removeModel(model: DictationModel): Promise<void> {
  await (await core()).invoke("dictation_remove", { model });
}

/** Text spoken in 16 kHz mono samples. */
export async function transcribe(samples: Float32Array, model: DictationModel): Promise<string> {
  const { invoke } = await core();
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return invoke<string>("dictation_transcribe", bytes, { headers: { "x-model": model } });
}

/** Chunks end to end. */
export function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * Resamples to `to` Hz. Going down, each output sample is the mean of the input samples it covers,
 * a simple low pass that keeps speech clean; going up, linear interpolation.
 */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    if (ratio > 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j]!;
      out[i] = sum / (end - start);
    } else {
      const x = i * ratio;
      const j = Math.floor(x);
      const next = input[Math.min(j + 1, input.length - 1)]!;
      out[i] = input[j]! + (next - input[j]!) * (x - j);
    }
  }
  return out;
}

/** Microphone recorder: mono samples, and a level (0 to 1) for the button while it listens. */
export class Recorder {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private dropped = false;

  constructor(private readonly onLevel: (level: number) => void = () => {}) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    // The microphone can take a while to open: it may be too late.
    if (this.dropped) return this.release();
    this.context = new AudioContext();
    const source = this.context.createMediaStreamSource(this.stream);
    // ScriptProcessor works in every webview Yume runs in; its output stays silent.
    this.node = this.context.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!;
      this.onLevel(Math.min(1, Math.sqrt(sum / data.length) * 6));
    };
    source.connect(this.node);
    this.node.connect(this.context.destination);
  }

  /** Stops and returns what was said, at 16 kHz. */
  async stop(): Promise<Float32Array> {
    const rate = this.context?.sampleRate ?? SAMPLE_RATE;
    const samples = concat(this.chunks);
    await this.release();
    return resample(samples, rate, SAMPLE_RATE);
  }

  async cancel(): Promise<void> {
    this.dropped = true;
    await this.release();
  }

  private async release() {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.context?.close().catch(() => {});
    this.node = null;
    this.stream = null;
    this.context = null;
    this.chunks = [];
  }
}
