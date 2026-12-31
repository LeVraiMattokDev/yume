# Yume launch trailer, version 4

- **Film:** `promo/gemini/gemini-v4.mp4`, 1920x1080, 60 fps, 39.6 s, H.264 and AAC stereo.
- **Base:** version 3 (`gemini-v3.mp4`, untouched). Script, music, titles, screens, pointer paths and cloud paths are the same unless listed here.
- **Paid services:** none.
- **Source:** `src/v4/` (it reuses `src/v3/` and `public/v3/`), `public/v4/`, `sources/`. `npm install`, then `npm run render:v4`.

## What changed

### 1. The white flashes

In version 3 a cream veil hid the change of place at both cloud dives. It stayed fully opaque for about 0.1 s, so several frames in a row held no picture at all. That is what looked like a dropped frame.

The veil is gone. The two places now cross over in 0.4 s behind the clouds, and a soft light swells over the picture for 0.4 s, then dies away in 0.6 s. The light is never more than 62% opaque, so there is a picture under it in every frame.

Mean light of the picture, measured frame by frame on the finished film (`sources/light.py`). "Spread" is the contrast left in the picture: near 0, the frame is empty.

| | First dive, version 3 | First dive, version 4 | Second dive, version 3 | Second dive, version 4 |
| --- | --- | --- | --- | --- |
| Brightest frame | 90.8% | 65.3% | 89.0% | 70.4% |
| Lowest spread | 2.6 | 7.8 | 1.7 | 5.3 |
| Largest step between two frames | 2.9 | 1.1 | 3.7 | 1.7 |
| Light rises | | 4.57 to 4.95 s, 0.4 s | | 33.05 to 33.50 s, 0.45 s |

The lift of the light on the last chord also used to switch on in one frame. It now rises over 0.4 s and is at its highest on the chord.

### 2. Shadows under the windows

Version 3 had one dark shadow, tucked under the lower edge. Every window, and the phone, now has three layers: a thin contact line, a soft pool 22 px below, and a wide, light halo (150 px of blur, 56 px below) that shows on all sides.

Measured beside the window at 7.5 s: the sky is at 42% light where there is no shadow, 38% at 70 px from the edge, 36% at 40 px and 32% at 8 px. The shadow fades to nothing about 190 px out.

### 3. The phone

Version 3 flew to another window. Now the camera stays. The desktop window that is already there slides 236 px to the left and shrinks to 83%, its content opens the thread, and the phone springs in from beyond the right edge with a slight tilt. The spring passes its place by about 2% and settles. The clouds in front move aside with the window.

On the finished film the phone enters the frame at 28.42 s and reaches its place at 28.90 s. Its left edge goes from 1920 to 1329 px, moves 49 px per frame at most, then slows down and settles.

### 4. The name

The note was right, and the version 3 notes were wrong to say that the vowel held still. In the last "Yume" the second resonance climbed from 1860 to 2155 Hz, which is the start of an "ay".

Among the existing takes, the ones that end on an open "è" are other seeds of the same spelling, "Yu-meh". Seed 9 is used for the opening line ("This is Yume") and seed 2 for the closing one. Nothing was generated again, and every other phrase is the version 3 reading, at the same times.

| | Second resonance over the last vowel | Phoneme recogniser, last sound | Silence between the syllables |
| --- | --- | --- | --- |
| Version 3, opening (seed 5) | 1870 to 2010 Hz, climbs | unclear ("er") | 0 ms |
| **Version 4, opening (seed 9)** | **1920 to 1700 Hz, falls** | **ɛ, as in "bed"** | **0 ms** |
| Version 3, closing (seed 5) | 1860 to 2155 Hz, climbs | ɛ | 0 ms |
| **Version 4, closing (seed 2)** | **1850 to 1745 Hz, falls** | **ɛ, as in "bed"** | **0 ms** |

An "ay" climbs, an open "è" does not. On the finished voice track the two words measure 525 and 510 ms. With no hint, speech recognition of the finished film writes the name as one word both times, "YouMeh" (version 3: "Yume"). Played on their own out of context, short extracts are less certain: the recogniser can also write "you met" or "you, Matt", which are open vowels too.

## Voice, music and license

The voice is still the free Qwen3-TTS voice (Apache 2.0) and still sounds synthetic; a paid voice is a separate decision. The music is "Serene View" by Arulo, https://mixkit.co/free-stock-music/discover/serene-view/ , Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree. Same mix as version 3.

## What is real and what is not

As in version 3: the interface is the real app in its built-in demo mode, with demo data. The runs use the demo agent, shown as "Dream". The pointer, the tap mark, the phone body, the moon, the shadows and the light are drawn. The change from the MCP screen to the thread is a cross-fade between two recordings of the app.
