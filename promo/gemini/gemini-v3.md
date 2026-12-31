# Yume launch trailer, version 3

- **Film:** `promo/gemini/gemini-v3.mp4`, 1920x1080, 60 fps, 39.6 s, H.264 and AAC stereo.
- **Base:** version 2 (`gemini-v2.mp4`, untouched). Script, music, screens and voice are the same unless listed here.
- **Paid services:** none.
- **Source:** `src/v3/`, `public/v3/`, `sources/`. `npm install`, then `npm run render:v3`.

## What changed

### 1. The name

**Spelling kept: "Yu-meh"**, no comma, read by the same Qwen3-TTS voice (seed 5). The opening line and the last line come from that one take. The rest of the script is the version 2 reading.

Nine spellings were read, two to seven takes each; the useful ones are below. The gap is the longest silence inside the word, measured on the waveform: 5 ms steps, silence is anything more than 30 dB under the peak of the word (`sources/voice/gap.py`).

| Spelling | Length of the word | Silence between the syllables | What speech recognition writes |
| --- | --- | --- | --- |
| "Yoo, meh" (version 2, closing line as generated) | 890 ms | 230 ms | You, meh |
| "Yoo, meh" (version 2, closing line as used, gap cut) | 715 ms | 55 ms | You, meh |
| "Yoo, meh" (version 2, opening line) | 745 ms | 0 ms, but drawn out | you, meh |
| "Yoomeh" | 495 ms | 0 ms | UMAI, sounds like "you-may" |
| "Youmé" | 455 ms | 0 ms | UMAE, sounds like "you-may" |
| "Yoo-meh" | 495 ms | 0 ms | UMAI, sounds like "you-may" |
| "Yumeh" | 465 ms | 0 ms | UMAI, sounds like "you-may" |
| "Yoomehh" | 480 ms | 0 ms | Yume, but ends on a slight "ay" |
| **"Yu-meh", seed 5, opening line** | **515 ms** | **0 ms** | **Yume** |
| **"Yu-meh", seed 5, closing line** | **540 ms** | **0 ms** | **Yume** |

The vowel of the kept take holds still (first resonance 560 to 730 Hz, second 1810 to 2040 Hz), which is "eh" and not the slide of "ay". The recogniser was given no hint about the name.

On the finished voice track the two words measure 540 ms and 565 ms (the tail is a little longer once mixed), with 0 ms of silence in both. Transcribed from the finished film, the name comes out as the single word "Yume" both times, at 0.90 s and 34.40 s by the recogniser's own clock.

**The ending:** the last chord lands at 33.47 s. The name was spoken at 34.22 s; it now comes one beat later, at 34.75 s, and the written name appears with it.

### 2. The two sheets of paper

Removed. The sky holds the clouds, the moon and the character, nothing else.

### 3. The cursor

The note was right. In version 2 the curve was applied, but it bowed by only 10% of the distance, the moves were short, and three of them happened while the camera was still flying. It read as straight lines.

- Every move now bows by 20 to 32% of its length, lasts longer, speeds up over the first two fifths and slows down over the rest.
- The two tiny hops inside the agent list are now one long arc and one loop.
- The app was filmed again with these moves, so what the pointer hovers and clicks is still real.
- The code, usage and MCP shots start half a beat to a beat earlier, so the camera has landed before the pointer leaves.

Measured on the finished film: the pointer was searched for in every frame of every move (`sources/cursor.py`) and found in 726 frames out of 731. "Bow" is the largest distance from the straight line between start and end. Speeds are in px/s at the start, at the peak and at the end. A straight, constant-speed move would show a bow of 0% and three equal speeds.

| Start | Duration | Frames found | Distance | Bow | Speed: start, peak, end | Peak reached at |
| --- | --- | --- | --- | --- | --- | --- |
| 5.16 s | 0.80 s | 53/53 | 447 px | 103 px (23%) | 156, 1439, 68 | 41% of the move |
| 6.30 s | 0.85 s | 56/56 | 297 px | 67 px (23%) | 105, 871, 22 | 41% of the move |
| 7.42 s | 0.66 s | 45/45 | 163 px | 51 px (32%) | 67, 623, 10 | 42% of the move |
| 8.31 s | 0.70 s | 48/48 | 397 px | 103 px (26%) | 116, 1412, 35 | 42% of the move |
| 9.29 s | 0.72 s | 49/49 | 404 px | 92 px (23%) | 136, 1405, 29 | 40% of the move |
| 10.32 s | 0.72 s | 49/49 | 369 px | 85 px (23%) | 159, 1274, 24 | 41% of the move |
| 12.09 s | 0.72 s | 49/49 | 480 px | 102 px (21%) | 159, 1640, 26 | 43% of the move |
| 15.95 s | 0.85 s | 57/57 | 506 px | 108 px (21%) | 159, 1470, 24 | 41% of the move |
| 18.57 s | 0.88 s | 58/58 | 731 px | 167 px (23%) | 220, 2063, 50 | 41% of the move |
| 20.20 s | 0.50 s | 36/36 | 243 px | 48 px (20%) | 334, 1336, 57 | 43% of the move |
| 21.28 s | 0.70 s | 48/48 | 275 px | 71 px (26%) | 82, 973, 20 | 41% of the move |
| 22.38 s | 0.62 s | 43/43 | 478 px | 94 px (20%) | 138, 1898, 63 | 41% of the move |
| 24.24 s | 0.52 s | 37/37 | 301 px | 77 px (26%) | 329, 1293, 60 | 40% of the move |
| 25.22 s | 0.80 s | 49/54 | 847 px | 194 px (23%) | 257, 2716, 301 | 41% of the move |
| 26.58 s | 0.72 s | 49/49 | 329 px | 94 px (29%) | 260, 1102, 34 | 42% of the move |

The same measure on version 2 gives bows of 9 to 12%. In the move at 25.22 s the last tenth of a second overlaps the camera leaving for the next window, so five frames are too blurred to locate and the end speed includes the camera.

### 4. The clouds

- **Resolution:** the clouds came from a 1280 px wide painting that was stretched. The painting is now upscaled four times with Real-ESRGAN (free, BSD license, run on this machine), which keeps the brush strokes. The cloud bank is 4920 px wide instead of 2952. The hero painting was upscaled twice, for the moment the camera goes through it.
- **Layers:** three planes. Far clouds are hazy, middle ones are sharp, near ones are out of focus. In the two dives ten clouds each have their own depth, so they grow and part at different speeds. In the flights between windows one plane passes behind the windows and two in front.
- **Movement:** in the dives the clouds rise from under the frame instead of appearing. The camera gathers speed from rest, is fastest just before the beat, then lets go. The flights use two springs in series: slow start, fastest on the beat, long landing.

### 5. The opening title

The logo comes in alone at 0.93 s and is still by 1.5 s. The subtitle starts at 2.46 s, about a second later, a little lower than before. Titles now fade and rise as whole words. They are no longer cut by an invisible edge, which is what looked like an overlap.

## Voice

Still the free Qwen3-TTS voice of version 2 (Apache 2.0). Only the name changed. It still sounds synthetic; a paid voice is a separate decision.

## Music and license

"Serene View" by Arulo, https://mixkit.co/free-stock-music/discover/serene-view/ , Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree. Same edit, build-up and hit as version 2.

## What is real and what is not

As in version 2: the interface is the real app in its built-in demo mode, with demo data. The runs use the demo agent, shown as "Dream", with models named Moon, Star and Cloud. The pointer, the tap mark, the phone body and the moon are drawn. The upscaler adds fine brush detail to the painted sky; it draws no new object.
