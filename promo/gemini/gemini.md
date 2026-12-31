# Yume Promo Trailer (Gemini)

- **Output:** `promo/gemini/gemini.mp4` (1920x1080, 16:9, 60 fps, 40.0 s, H.264 + AAC 192 kbps stereo)
- **Built with:** Remotion 4 + React + TypeScript using Yume's real screenshots (`2880x1800` desktop, `780x1688` phone) and Yume's native fonts (`Fraunces Variable`, `Onest Variable`, `Geist Mono Variable`).
- **Paid services used:** None. All assets, music, voice-over, and tooling are 100% free or local open source.

## Script, Timings, and On-Screen Text

| Time | Scene & Real UI | On-Screen Text | Voice-Over |
| --- | --- | --- | --- |
| 0.0 - 3.4 s | Painted cobalt sky hero (`hero-clean.png`, cleaned of "Mathys" and "matt0k") | **Every agent.** / **One place.** | "Every coding agent you use. One calm place." (0.32 - 3.61 s) |
| 3.2 - 4.5 s | Painted cloud push-through transition (`day.jpg` clouds) into Yume window on the musical beat drop | *(none)* | *(musical breath / beat drop at 4.4 s)* |
| 4.4 - 10.25 s | Home workspace (`01-home.webp`), smooth zoom into open agent picker (`05-agent-picker.webp`), then active thread (`02-thread-git.webp`) | **Use the agents you already have.** | "Claude Code, Codex, Gemini, Cursor, and more. With the subscriptions you already pay for." (4.65 - 10.13 s) |
| 10.25 - 17.2 s | Compare setup (`35-compare-setup.webp`), hero 3-column Compare view (`36-compare.webp`, held 3.6 s), side-by-side code diff (`37-compare-files.webp`) | **Same task. Different agents.** (`Up to 4 agents · Isolated worktrees`) | "Run up to four agents on the same task, each in its own worktree. Compare every diff, and keep the best one." (10.45 - 16.66 s) |
| 17.2 - 21.25 s | Streaming thread (`07-streaming.webp`) zoomed cleanly onto nested sidebar sub-agents and top live status bar | **See what every sub-agent is doing.** | "Watch every sub-agent work live, nested right beneath its thread." (17.35 - 21.31 s) |
| 21.25 - 25.9 s | Files code viewer (`28-files.webp`) snapping live into built-in Browser (`29-browser.webp`) on the exact same thread | **Read the code. Check the result.** | "Inspect the code, then test the live app in the built-in browser." (21.50 - 24.96 s) |
| 25.9 - 29.6 s | Usage by model (`27-usage-models.webp`) sliding cleanly into MCP servers (`04-mcp.webp`) | **Track usage. Connect your tools.** | "Track usage by model, and plug in your MCP tools." (26.00 - 29.46 s) |
| 29.6 - 35.25 s | Desktop approval (`06-approval.webp`) paired with the exact same approval on real phone (`45-phone-approval.webp`), tap on Allow, desktop resumes (`02-thread-git.webp`) | **Away from your desk? Use your phone.** / `Over Tailscale` | "Step away from your desk, and approve tool calls right from your phone, over Tailscale." (29.80 - 34.36 s) |
| 35.1 - 40.0 s | Return to painted cobalt sky warmed by golden-hour horizon (`day.jpg` + `sunset.jpg`) with painted crescent moon (`moon-alpha.png`) | **Yume** / **Free and open source.** / `github.com/LeVraiMattokDev/yume` | "Yume. Free and open source." (36.35 - 38.95 s) |

## Music

- **Title:** Serene View
- **Artist:** Arulo
- **Source URL:** https://mixkit.co/free-stock-music/discover/serene-view/ (direct file: https://assets.mixkit.co/music/443/443.mp3)
- **License:** Mixkit Stock Music Free License (https://mixkit.co/license/#musicFree) - free for commercial and non-commercial video, social media, and online marketing with no attribution required.
- **Arrangement:** Cut so the ambient beatless Rhodes chords play during the painted intro (`0.0 - 4.4 s`), the percussive pulse lands right on the reveal of Yume's real workspace (`4.4 s`), the music smoothly ducks under every voice-over line, and crossfades back to calm beatless chords for the painted moon outro (`34.6 - 40.0 s`). Ultra-subtle synthesized glass clicks and breeze swells (generated locally via Python DSP) accent key UI transitions.

## Voice-Over (TTS)

- **Engine & Model:** Kokoro-82M v1.0 ONNX (`kokoro-v1.0.onnx` + `voices-v1.0.bin`) run locally via `kokoro-onnx` (Python).
- **Voice:** `am_onyx` (deep, calm, natural male voice; rendered with phonetic `"Yumé"` for accurate Japanese pronunciation of Yume, lightly polished with 75 Hz high-pass, subtle warmth/presence EQ, and gentle studio compression in ffmpeg).
- **License:** Apache 2.0 (https://huggingface.co/hexgrad/Kokoro-82M, runtime wrapper MIT/Apache-2.0 at https://github.com/thewh1teagle/kokoro-onnx). No paid TTS service was needed.

## How the Painted Intro and Outro Were Built

- **No generated objects or devices:** Every painted frame comes strictly from the provided artwork (`hero-character-cobalt-sky.png`, `yume-logo-painted-moon.png`, `skies/day.jpg`, `skies/sunset.jpg`).
- **Removing "Mathys" and "matt0k":** Both painted words sat on clean solid cobalt sky in `hero-character-cobalt-sky.png`. They were removed via a local Python/Pillow script using feathered texture patches cloned directly from adjacent gouache sky pixels in the same canvas, color-matched row-by-row to preserve the original brushstroke grain and gradient with zero visible seam.
- **Intro animation:** Slow Remotion camera push-in (`1.02 -> 1.13`) with gentle vertical drift, an atmospheric low-opacity drifting cloud-haze pass sampled from `day.jpg`, and a painted cloud veil transition (`3.15 - 4.55 s`) parting directly into Yume's real desktop window.
- **Outro animation:** The painted cobalt backdrop (`day.jpg`) smoothly warms into end-of-day light by blending `sunset.jpg` through a bottom-up gradient mask. The painted crescent moon was extracted from `yume-logo-painted-moon.png` with color-decontaminated alpha (`moon-alpha.png`) so its gouache edges float cleanly over the warming sky above the Fraunces `Yume` wordmark and GitHub URL.
