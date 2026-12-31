# Yume launch trailer, Claude version

`claude.mp4`: 1920x1080, 60 fps, 40.5 s, H.264 and AAC stereo. Built with Remotion; `README.md` says how to render it again.

## Script

| Time (s) | Picture | On screen | Voice |
| --- | --- | --- | --- |
| 0 to 3.6 | The painted hero, moving slowly | Every agent. / One place. (1.5) + small moon and Yume | 0.7 "Every coding agent you use, in one place." |
| 3.6 to 4.6 | The camera dives through the painted clouds | | |
| 4.6 to 10.6 | New thread: the agent picker opens, Claude Opus is picked | Use the agents you already have. | 4.6 "Claude Code, Codex, Gemini CLI and more. With the subscriptions you already have." |
| 10.6 to 18.3 | Compare: the task is typed and sent, three columns run side by side; results stay up from 16.0 | Same task. Different agents. | 10.9 "Give three agents the same task." 13.2 "Each one works in its own worktree." 16.8 "Keep the one you like." |
| 18.3 to 21.7 | Three sub-agents appear under their thread | See what every sub-agent is doing. | 18.6 "Follow every sub-agent, live." |
| 21.7 to 26.0 | The code in the Files panel, then the edited page in the built-in browser, switched to dark | Read the code. / Check the result. (23.2) | 21.9 "Read the code." 23.4 "Then check the page, right there." |
| 26.0 to 29.4 | Usage page, then MCP servers | Track usage. / Connect your tools. (28.2) | 26.1 "See what every model costs." 28.2 "Plug in your MCP servers." |
| 29.4 to 34.7 | Desktop and phone views of one thread; the edit is allowed on the phone and the desktop moves on | Away from your desk? Use your phone. / Over Tailscale (30.2) | 30.0 "Away from your desk?" 31.3 "Approve the edit on your phone, and the work goes on." |
| 34.7 to 35.4 | The window shrinks into the painted sky, evening light | | |
| 35.4 to 40.5 | The moon logo over the hero | Yume / Free and open source. / github.com/LeVraiMattokDev/yume | 36.0 "Yume." 36.9 "Free, and open source." |

## Music

- "Home" by Eugenio Mininni, from Mixkit.
- Page: https://mixkit.co/free-stock-music/mood/dreamy/ (file: https://assets.mixkit.co/music/551/551.mp3)
- License: Mixkit Stock Music Free License, https://mixkit.co/license/#musicFree, checked on 2026-12-31. No attribution required. The track may not be passed on as a file of its own.
- The cuts follow its beat (0.855 s). The film uses its quiet opening, then its last nine bars, so the real final chord lands on the moon.

The clicks, key ticks and the cloud whoosh are synthesised in `audio/mix.py`. No sample was used.

## Voice

- Qwen3-TTS 1.7B (Apache-2.0), run locally with qwentts.cpp (MIT), 8-bit GGUF weights by Serveurperso (Apache-2.0).
- The voice was designed from a written description: a man in his fifties, deep, warm, unhurried. It copies no real person and no recording was used. Prompt and seeds are in `audio/voice.sh`.

## The painted intro and outro

They use only `hero-character-cobalt-sky.png` and the moon logo from the provided assets. The painting was cut into layers with OpenCV: sky, clouds, moon, birds, sheets of paper, and the figure on the rock. The sky behind them was filled in from its own blue, which also removed the lettering at the top. The layers move at different depths. The clouds of the passage are pieces of the painted clouds. The evening light is a colour gradient over the painting. Nothing was generated.

## What is real, and what is staged

- Every interface shot is the real Yume app running from this repository, filmed frame by frame. Nothing was redrawn. Some takes are sped up or slowed down.
- The picker lists the real agents. The runs themselves use the app's built-in demo agent, so the columns read "Dream (demo)" with the models Moon, Star and Cloud. The answers, costs, usage figures and other threads are demo data.
- The pointer and tap marks are drawn on top, at the positions and times of the real input events.
- The page with the dark mode button is a small demo site.

No paid service was used, and none was needed.
