#!/bin/bash
# Qwen3-TTS 1.7B through qwentts.cpp, on the CPU. 1) a voice from a written description, no real person copied.
# 2) that voice reads the whole script in one go, so breaths and pauses are its own.
# Run in a folder that holds qwentts.cpp/ and gg/ (the GGUF files). One at a time: a run needs about 4 GB.
set -e
D="A man in his early fifties with a deep, warm, slightly husky baritone. He talks to one friend across a table, close to the microphone. Conversational and human: his pitch rises and falls, he slows down on the words that matter, leaves real pauses between sentences and takes soft audible breaths before he speaks. American accent. No announcer tone, no advertising energy."
Q=qwentts.cpp/build/qwen-tts; C=gg/qwen-tokenizer-12hz-Q8_0.gguf
if [ "$1" = design ]; then
  $Q --model gg/qwen-talker-1.7b-voicedesign-Q8_0.gguf --codec $C --instruct "$D" --lang English --seed "$2" --temp 0.9 --codec-chunk-dur 6 -o design.wav < script.txt
else   # read <seed> [text] [out]; the film uses seed 3 for script.txt and seed 7 for end.txt.
  # ref.spk and ref.rvq come from about 10 s of design.wav, ref.txt is what is said there
  $Q --model gg/qwen-talker-1.7b-base-Q8_0.gguf --codec $C --ref-spk ref.spk --ref-rvq ref.rvq --ref-text ref.txt --lang English --seed "$2" --temp 0.85 --codec-chunk-dur 6 -o "${4:-read.wav}" < "${3:-script.txt}"
fi
