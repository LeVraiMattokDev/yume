# Yume · Astra

40 seconds at 30 fps. All interface shots are crops of [Yume demo captures](https://github.com/LeVraiMattokDev/yume/tree/1aa5bf4e6a837de96f11500a872492432798ab62/promo-assets). The comparison uses the captured duration formatter. The browser shows a local site. The approval shot matches the same edit across desktop and phone and ends on the tap.

| Seconds | Voice | Screen |
| --- | --- | --- |
| 0 to 3.5 | Every coding agent. One place. | Every agent. One place. |
| 3.5 to 6.5 | Yume brings your threads together on your desktop. | All your threads. One desktop. |
| 6.5 to 10 | Use the subscriptions you already have. | Keep your subscriptions. |
| 10 to 12 | One prompt. Up to four agents. | One prompt. Up to four agents. |
| 12 to 17 | Compare their changes side by side, and keep the one you like. | Same task. Different agents. / Keep your favorite. |
| 17 to 21 | See which sub-agent needs your input. | Which sub-agent needs you? |
| 21 to 25.5 | Open the file. Preview the site, right inside the app. | Open the file. / Preview it inside Yume. |
| 25.5 to 29 | Track usage. Connect tools with MCP. | Track usage. / Connect tools with MCP. |
| 29 to 35 | Away from your desk? Review the edit, and approve it from your phone. | Away from your desk? / Approve edits from your phone. / Over Tailscale |
| 35 to 40 | Yume. Free and open source. | Yume / Free and open source. / github.com/LeVraiMattokDev/yume |

**Music** · [Paper Moons](https://github.com/LeVraiMattokDev/yume/blob/feature/promo-astra/promo/astra/score.py), an original 120 BPM instrumental under the [repository MIT license](../../LICENSE). The script synthesizes the keys, bass, percussion and taps locally and ducks the score under speech. No samples or paid services.

**Voice** · Local [Kokoro 82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0 weights), 65% am_fenrir and 35% am_michael, via [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (MIT). The mix slows the read by a factor of 1.05.

**Paint** · Remotion pushes into the supplied hero, keeping the bottom signature outside the frame. A feathered patch of neighboring sky covers the upper lettering. The day painting drifts and dissolves into dusk as the phone appears. The original painted moon settles into the evening sky on a damped spring.

**Rebuild** · In this folder run `npm ci` and `npm run render`. The lossless mix is included. To remake it, install `kokoro-onnx==0.7.0 numpy scipy soundfile` with Python 3.11, place [kokoro-v1.0.onnx and voices-v1.0.bin](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) here and run `python voice.py` followed by `python score.py`.
