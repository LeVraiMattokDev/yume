# How this trailer is made

`npm install`, then `npm run studio` to scrub or `npm run render` for `out/trailer.mp4`. Everything the render needs is in `public/`.

The other folders are the sources of those files. They only matter if you want to film or mix again. They expect a work folder in `WORK`.

| Folder | Makes | Notes |
| --- | --- | --- |
| `capture/` | `public/ui/*.mp4`, `src/takes.json` | `yume-demo.patch` goes on commit `c19d138` in `$WORK/yume-src`. It adds demo content for the built-in demo agent, and no interface change. The scripts go in `$WORK/cap`: `up.sh` starts the app, `t1` to `t8` film it (`t6` also films take 7), `bake.mjs` retimes the takes to 60 fps. |
| `paint/` | `public/paint/*.png` | Cuts the hero painting into layers. |
| `audio/` | `public/audio/mix.wav` | `voice.sh`, then `music.py`, then `mix.py`, run from `$WORK/mix`. The track goes in `$WORK/music/551.mp3`. It is not committed on its own, since the license does not allow passing it on as a file. |
