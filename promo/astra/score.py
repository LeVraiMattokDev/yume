"""Paper Moons. Original score and mix for Yume, under the repository MIT license."""

import numpy as np
import soundfile as sf
from scipy import signal

sr = 48000
rng = np.random.default_rng(42)
time = np.arange(sr * 40) / sr
bed = np.zeros((len(time), 2))
voice = np.zeros(len(time))
sin = np.sin
tau = np.pi * 2


def add(at, wave, pan=0):
    i = round(sr * at)
    part = bed[i : i + len(wave)]
    part += wave[: len(part), None] * np.sqrt([1 - pan, 1 + pan])


def key(at, note, vol, decay, pan=0, soft=False):
    t = time[: int(sr * decay * 5)]
    p = tau * 440 * 2 ** ((note - 69) / 12) * t
    tone = 0.58 * sin(p) + 0.42 * sin(p * 1.0019)
    tone += (0.11 if soft else 0.32) * sin(2.001 * p) * np.exp(-4 * t)
    tone += 0.13 * sin(3.008 * p) * np.exp(-9 * t) + 0.08 * sin(5.02 * p) * np.exp(
        -25 * t
    )
    add(
        at,
        vol * tone * (1 - np.exp(-t / (0.16 if soft else 0.003))) * np.exp(-t / decay),
        pan,
    )


chords = [
    (38, 57, 61, 64, 66, 73),
    (42, 57, 61, 64, 68, 76),
    (35, 54, 57, 61, 64, 73),
    (33, 52, 59, 61, 64, 71),
    (38, 54, 57, 61, 64, 69),
    (40, 56, 59, 62, 66, 71),
    (42, 57, 61, 64, 68, 73),
    (37, 52, 56, 59, 64, 68),
]
for b, idx in enumerate([0, 1, 2, 3, 4, 5, 6, 7, 0, 3, 2, 5, 6, 3, 4, 5, 2, 3, 0, 0]):
    a = 2 * b
    c = chords[idx]
    for j, n in enumerate(c[1:5]):
        key(a + 0.026 * j, n, 0.115, 1.22, (-1) ** j * 0.57, True)
    key(a, c[0], 0.32, 1.06, 0, True)
    if b < 19:
        for j, k in enumerate(([2, 4, 5, 3], [3, 5, 4, 2], [4, 2, 3, 5])[b % 3]):
            at = a + [0, 0.375, 0.75, 1.5][j]
            key(at, c[k], [0.34, 0.19, 0.27, 0.15][j], 0.51, (-1) ** j * 0.32)
            key(at + 0.375, c[k], 0.066, 0.36, (-1) ** (j + 1) * 0.7)
    if 2 <= b < 17:
        for j in [0, 1, 1.75] if b % 2 else [0, 0.75, 1]:
            t = time[:16000]
            add(
                a + j,
                0.63
                * sin(tau * (49 * t + 2.7 * (1 - np.exp(-36 * t))))
                * np.exp(-15 * t),
            )
        for j in [0.5, 1.5]:
            t = time[:9000]
            noise = signal.lfilter([1, -0.8], [1], rng.normal(size=len(t)))
            add(
                a + j, 0.12 * (noise + 1.6 * sin(tau * 192 * t)) * np.exp(-34 * t), 0.18
            )
        for j in range(1, 16, 2 if b in range(5, 14) else 4):
            t = time[:3400]
            noise = signal.sosfilt(
                signal.butter(2, 7400, "high", fs=sr, output="sos"),
                rng.normal(size=len(t)),
            )
            add(
                a + j * 0.125 + 0.009,
                noise * 0.073 * np.exp(-78 * t),
                rng.uniform(-0.6, 0.6),
            )
        key(a + 0.77, c[0] + 12, 0.22, 0.21)
        key(a + 1.26, c[0], 0.27, 0.24)
for at in [3.5, 9.95, 12, 17, 21, 23, 25.5, 29, 31, 35.5]:
    t = time[:sr]
    wind = signal.sosfilt(
        signal.butter(2, [490, 2400], "bandpass", fs=sr, output="sos"),
        rng.normal(size=len(t)),
    )
    add(at - 0.65, wind * 0.14 * np.exp(-28 * (t - 0.62) ** 2), -0.24)
for at in [6.45, 11.86, 16.15, 19.65, 33.48]:
    key(at, 88, 0.23, 0.043)
    key(at + 0.048, 81, 0.16, 0.053)
for j, n in enumerate([69, 76, 78, 85]):
    key(36 + j * 0.17, n, 0.29, 0.88, 0.18 * j - 0.25)

duck = np.ones_like(time)
for i, at in enumerate(
    [0.35, 3.54, 6.94, 9.96, 12.41, 17.42, 21.14, 25.72, 29.24, 31.12, 36.39]
):
    x, rate = sf.read(f"{i}.wav")
    x = signal.resample_poly(x, 210, 100)
    x = signal.sosfilt(signal.butter(2, 68, "high", fs=sr, output="sos"), x)
    x = np.tanh(0.155 * x / np.std(x))
    start = round(at * sr)
    voice[start : start + len(x)] = x
    duck = np.minimum(
        duck, np.clip(0.63 + np.maximum(at - time, time - at - len(x) / sr), 0.63, 1)
    )
bed *= (
    (0.082 / np.std(bed)) * duck[:, None] * np.clip((40 - time[:, None]) / 1.55, 0, 1)
)
sf.write("music.wav", bed, sr)
sf.write("speech.wav", voice, sr)
sf.write("public/mix.flac", 0.92 * np.tanh(voice[:, None] * 1.18 + bed), sr)
