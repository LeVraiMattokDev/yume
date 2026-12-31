#!/bin/bash
# Runs in $WORK/tts, with qwentts.cpp built there and its GGUF files in gg/.
cd "${WORK:?}/tts" || exit 1
TTS=qwentts.cpp/build/qwen-tts; CODEC="--codec gg/qwen-tokenizer-12hz-Q8_0.gguf"
# 1. A voice designed from words alone. No recording of anyone goes in.
$TTS --model gg/qwen-talker-1.7b-voicedesign-Q8_0.gguf $CODEC --lang English --seed 3 -o g1.wav < ref.txt --instruct "A man in his fifties with a deep, low, warm baritone voice. Calm and unhurried, close to the microphone, like a documentary narrator speaking to one person. American accent. Natural and understated, no advertising energy."
# 2. Its codes (g1.spk, g1.rvq) come from the codec tool of qwentts.cpp; every line is then read in that same voice.
say() { for s in $3; do echo "$2" | $TTS --model gg/qwen-talker-1.7b-base-Q8_0.gguf $CODEC --ref-spk g1.spk --ref-rvq g1.rvq --ref-text ref.txt --lang English --seed $s --temp 0.75 --max-new 160 -o lines/$1_$s.wav; done; }
mkdir -p lines
say l1 "Every coding agent you use, in one place." 2
say l2b "Claude Code, Codex, Gemini CLI and more. With the subscriptions you already have." 2
say l3 "Give three agents the same task. Each one works in its own worktree. Keep the one you like." 1
say l4b "Follow every sub-agent, live." 2
say l5 "Read the code. Then check the page, right there." 2
say l6 "See what every model costs. Plug in your MCP servers." 1
say l7 "Away from your desk? Approve the edit on your phone, and the work goes on." 2
say l8 "Yoomay. Free, and open source." 1
