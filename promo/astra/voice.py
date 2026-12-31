import soundfile as sf, numpy as np
from kokoro_onnx import Kokoro

k = Kokoro("kokoro-v1.0.onnx", "voices-v1.0.bin")
lines = [
    "Every coding agent. One place.",
    "Yoo meh brings your threads together on your desktop.",
    "Use the subscriptions you already have.",
    "One prompt. Up to four agents.",
    "Compare their changes side by side, and keep the one you like.",
    "See which sub agent needs your input.",
    "Open the file. Preview the site, right inside the app.",
    "Track usage. Connect tools with M C P.",
    "Away from your desk?",
    "Review the edit, and approve it from your phone.",
    "Yoo meh. Free and open source.",
]
for i, line in enumerate(lines):
    a, s = k.create(
        line,
        voice=k.get_voice_style("am_fenrir") * 0.65
        + k.get_voice_style("am_michael") * 0.35,
        speed=0.97,
    )
    sf.write(f"{i}.wav", a, s)
    print(i, len(a) / s, flush=True)
