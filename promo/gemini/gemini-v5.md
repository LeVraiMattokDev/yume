# Yume launch trailer, version 5

- **Film:** `promo/gemini/gemini-v5.mp4`, 1920x1080, 60 fps, 39.6 s, H.264 and AAC stereo.
- **Base:** version 4 (`gemini-v4.mp4`, untouched). Only the phone shot changes.
- **Paid services:** none.
- **Source:** `src/v5/` (it uses the version 4 film with another last shot), `public/v5/`, `sources/capture5/`, `sources/splice.py`.

## What changed

### 1. The approval happens on the phone

In version 4 nothing clicked on the desktop, but both screens changed in the same frame (31.47 s) and the mark of the finger was pale, so it looked like a click on "Allow once".

- **A visible tap:** a finger mark comes down on "Allow", and a blue circle with a white edge spreads from it, from 46 to 176 px wide in 0.7 s. The tap that opens the thread has the same circle.
- **The desktop follows:** it changes 0.30 s after the phone. Both screens were filmed together; the desktop is played 0.32 s late so that the order can be seen. In the app the two are almost simultaneous.
- **Earlier:** the approval comes about 0.9 s sooner than before, so there is time to see the answer being written on both screens before the clouds.

| On the finished film | Time |
| --- | --- |
| Finger touches the thread in the list | 29.52 s |
| The thread is open on the phone | 29.68 s |
| Finger touches "Allow", the circle starts | 30.55 s |
| The phone changes | 30.72 s |
| The desktop changes | 31.02 s |

No pointer is on the desktop in this part: from 29 to 32 s the search for its shape scores 0.64 at most, against 0.94 to 0.98 when it is there.

### 2. The notch

The app was filmed again with 62 px kept free at the top of the phone instead of 50. The free space between the notch and the app, measured in every frame from 29 to 32 s, is at least 21 px. It was 9 px in version 4.

### 3. The sound

The voice and the music are the same. The two soft tap sounds moved with the taps.

## What did not change

Only 26.0 to 33.4 s was rendered again, between two key frames, and joined to the version 4 file without encoding the rest again (`sources/splice.py`).

- **0 to 26.0 s and 33.4 s to the end:** every picture is bit for bit the one of version 4.
- **26.0 to 28.0 s and 33.0 to 33.4 s:** same pictures, encoded again. The difference is invisible (PSNR 42.6 dB or more).
- **Sound:** identical outside 29.5 to 31.8 s.

To make the film again: `npm run render:v5` renders all of it. To keep the version 4 data, render `--frames=1560-2003 --muted`, render the sound with `--codec=aac`, then use `sources/splice.py`.

## What is real and what is not

As in version 4: the interface is the real app in its built-in demo mode, with demo data, and the runs use the demo agent, shown as "Dream". The finger, its circle and the phone body are drawn. The finger is drawn 0.14 s ahead of the recorded tap, so that the button is seen under it before the app answers.
