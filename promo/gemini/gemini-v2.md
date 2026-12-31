# Yume launch trailer, version 2

- **Film:** `promo/gemini/gemini-v2.mp4`, 1920x1080, 60 fps, 39.6 s, H.264 and AAC stereo.
- **Base:** the first version in this folder (`gemini.mp4`, untouched), with the app recordings and the painted dive of the version on `feature/promo-claude`.
- **Paid services:** none. Remotion, ffmpeg, Qwen3-TTS and the music are all free to use here.
- **Source:** `src/v2/` (film), `public/v2/` (recordings, painting, mix), `sources/` (how they were made). `npm install`, then `npm run render:v2`.

## What changed, point by point

1. **Motion.** The still screenshots are gone. The film now shows recordings of the running app, played at their real speed. The windows hang in one painted sky and a single camera flies from one to the next, with a slow push during every shot. Everything that enters or moves uses one of three Remotion springs, all damped past any bounce. The pointer follows cubic Bezier curves with a slow start and a slow end; the app received the same moves while it was recorded, so what it hovers and clicks is real. The hard cut near 0:35 is now a dive through painted clouds. Every shot starts on a beat of the music (118 bpm), and every click falls on a beat or a half beat.
2. **Painting.** The moon is a new crescent with crisp edges, drawn on top of the sky. The birds are gone. Two clean sheets of paper are left. The sky, the clouds and the character are still the original painting.
3. **Framing.** Every window is shown whole, with sky around it. The usage chart is complete. The MCP list shows each server once. The demo label is gone. The phone is a plain drawn body around the real mobile interface, recorded at phone size.
4. **Copy.** One short line per shot, no slogan. The voice says "Yume" at the start and ends on "Yume. Free, and open source." The long line about the agents is now two short ones, and "calm" is gone.
5. **Voice.** Qwen3-TTS replaces Kokoro. See below.
6. **Music.** Still "Serene View". It drops about 4 dB under the voice. A riser, a pulse and a held chord build up over the last six seconds before the end, the low end thins out, and the last chord of the track lands with a sub, a wide chord and a cymbal.

## Script

| Time | Picture | On screen | Voice |
| --- | --- | --- | --- |
| 0.0 | Character under the moon | Yume / All your coding agents in one app | This is Yume. Every coding agent you use, in one place. |
| 3.6 | Dive through the clouds, first drum at 5.0 | | |
| 5.0 | Agent picker, a model is chosen | Pick your agent | Claude Code, Codex, Gemini, on the subscriptions you already have. |
| 10.1 | Compare is opened, a third agent added, one task sent | One task, three agents | Give one task to three agents. |
| 13.1 | Three answers side by side | Compare the results | Then keep the result you like. |
| 17.2 | Three sub-agents start under their thread | Follow every sub-agent | See what each sub-agent is doing. |
| 20.3 | A file, then the built-in browser | Read the code / Try the page | Read the code. Try the page. |
| 24.3 | Usage | See what you spend | Check what you spend. |
| 26.4 | MCP servers | Add MCP servers | Add your own tools. |
| 28.4 | The same request on the computer and on the phone, allowed from the phone | Approve from your phone / Over Tailscale | Away from your desk? Approve it from your phone. |
| 32.5 | The windows sink into the sky, dive through the clouds, last chord at 33.5 | | |
| 33.5 | Character, moon, evening light | Yume / Free and open source / github.com/LeVraiMattokDev/yume | Yume. Free, and open source. |

## Voice

**Kept: Qwen3-TTS 1.7B** (Apache 2.0, https://github.com/QwenLM/Qwen3-TTS), run on this machine with qwentts.cpp. The voice was made from a written description (a man in his fifties, deep, warm, slightly husky, talking to a friend). It copies no real person. It then read the whole script in one go, so the breaths and pauses are its own. The last line is a separate take of the same voice.

| Measured on the full read | Naturalness (UTMOS, out of 5) | Pitch | Pitch spread | Pauses with a breath-like sound |
| --- | --- | --- | --- | --- |
| **Qwen3-TTS, kept** | **4.52** | 98 Hz | **3.6 semitones** | **12 of 15** |
| Qwen3-TTS, deeper description | 4.47 | 90 Hz | 2.4 semitones | 7 of 14 |
| Kokoro, `am_onyx` | 4.38 | 88 Hz | 2.4 semitones | all pauses the same length |

**The name** is written "Yoo, meh" for the voice. "Yumeh", "Yoomeh" and the Japanese spelling came out as "you-may". A phoneme recogniser reads the kept takes as /juː mɛ/, two syllables, at the start and at the end.

**Limit:** these are measurements, not a listener. They say the voice is livelier than the first one. Whether it sounds like a person is for Mathys to judge by ear. It remains a synthetic voice.

## Music

- **"Serene View" by Arulo**, https://mixkit.co/free-stock-music/discover/serene-view/ (file: https://assets.mixkit.co/music/443/443.mp3)
- **License:** Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree. Free for videos, no attribution required. The track may not be passed on as a file of its own.
- **Edit:** cut on its own beats. The beatless intro plays over the painting, the drums enter with the app, and from 17.2 s the film uses the end of the track, so its real last chord closes the film.
- The build-up, the hit, the clicks and the air are synthesised in `sources/mix.py`. No sample was used.

## What is real and what is not

- The interface is the real app, computer and phone, running in its built-in demo mode. Nothing in it was redrawn.
- The runs use the app's demo agent, shortened to "Dream" on screen, with models named Moon, Star and Cloud. The answers, costs and usage figures are demo data. The changes made to the demo are in `sources/capture/demo.patch`. Showing Claude Code, Codex and Gemini side by side would need real runs on real accounts.
- The demo agent's own row was hidden from the agent list, as in a normal install.
- Drawn for the film: the pointer, the tap mark, the phone body with its status bar, the moon and the two sheets.
