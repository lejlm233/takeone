#!/bin/sh
# Create a showreel project from the starter.
#   sh scaffold.sh <project-dir> [--audio synth|tone|layer|file|none] [--size WxH] [--fps N]
#     synth (default)  score.mjs       tier 1: built-in synth (electronic, UI, retro, abstract)
#     tone             score.tone.js   tier 2: Tone.js offline (sampled piano, convolution reverb, cinematic)
#     layer            both            tier 2 music rendered raw to audio/tone.wav; score.mjs loads it and adds SFX on top (sound.md §1)
#     none             no score        silent piece (loops, footage for another edit)
#     file             no score        prepared final mix (AUDIO_FILE=audio/final.wav)
#   --size / --fps write delivery.json, the spec build.sh and inspect.mjs read back. Defaults 1920x1080 @ 30.
# Gives you: index.html (render(t) page) · motion.js (helpers) · kit.js (style techniques: halftone, wobble, paper, glow, iso…) · timeline.js (shared clock) · the score file(s) above ·
#            delivery.json (confirmed delivery spec) · build.sh (one-command rebuild + technical checks) · package.json (ESM)
set -e
SKILL=$(cd "$(dirname "$0")/.." && pwd)
DEST=
AUDIO=synth
SIZE=1920x1080
FPS=30
while [ $# -gt 0 ]; do
  case "$1" in
    --audio) AUDIO=${2:?--audio needs synth|tone|layer|file|none}; shift 2 ;;
    --audio=*) AUDIO=${1#--audio=}; shift ;;
    --size) SIZE=${2:?--size needs WxH, e.g. 1080x1920}; shift 2 ;;
    --size=*) SIZE=${1#--size=}; shift ;;
    --fps) FPS=${2:?--fps needs a number, e.g. 30}; shift 2 ;;
    --fps=*) FPS=${1#--fps=}; shift ;;
    -*) echo "✗ unknown option $1 (usage: sh scaffold.sh <project-dir> [--audio synth|tone|layer|file|none] [--size WxH] [--fps N])"; exit 1 ;;
    *) if [ -z "$DEST" ]; then DEST=$1; else echo "✗ unexpected argument $1"; exit 1; fi; shift ;;
  esac
done
[ -n "$DEST" ] || { echo "usage: sh scaffold.sh <project-dir> [--audio synth|tone|layer|file|none] [--size WxH] [--fps N]"; exit 1; }
case "$AUDIO" in synth|tone|layer|file|none) ;; *) echo "✗ --audio must be synth | tone | layer | file | none (got '$AUDIO')"; exit 1 ;; esac
case "$SIZE" in *[!0-9x]*|*x*x*|x*|*x) echo "✗ --size must be WxH with even numbers, e.g. 1080x1920 (got '$SIZE')"; exit 1 ;; esac
W=${SIZE%x*}; H=${SIZE#*x}
[ -n "$W" ] && [ -n "$H" ] || { echo "✗ --size must be WxH, e.g. 1080x1920 (got '$SIZE')"; exit 1; }
[ $((W % 2)) -eq 0 ] && [ $((H % 2)) -eq 0 ] || { echo "✗ --size needs even numbers for H.264 (got '$SIZE')"; exit 1; }
case "$FPS" in ''|*[!0-9]*) echo "✗ --fps must be a positive whole number (got '$FPS')"; exit 1 ;; esac
[ "$FPS" -gt 0 ] || { echo "✗ --fps must be a positive whole number (got '$FPS')"; exit 1; }
if [ -e "$DEST/index.html" ]; then echo "✗ $DEST/index.html already exists; not overwriting"; exit 1; fi

mkdir -p "$DEST"
ST="$SKILL/assets/starter"
cp "$ST/index.html" "$ST/motion.js" "$ST/timeline.js" "$ST/narration.js" "$ST/preview.js" "$ST/package.json" "$DEST/"
# kit.js 是公共技法库（网点 / 抖线 / 纸纹 / 发光 / 等距投影 / 字幕条……）：画面源码从 ./kit.js 取用，
# 只读不改——它是所有片子共用的依赖，要用的函数它没有就在画面源码里自己写。
cp "$ST/kit.js" "$DEST/"
# 封面是第二份画面源码：cover.html 只负责一张静态图，和片子共用 motion.js / 字体 / 素材。
# 老工程没有这两个文件时，监视器的封面态会明确报「还没有封面页」，而不是一片黑。
cp "$ST/cover.html" "$ST/cover.js" "$DEST/"
case "$AUDIO" in
  synth) cp "$ST/score.mjs" "$DEST/" ;;
  tone)  cp "$ST/score.tone.js" "$DEST/" ;;
  layer) cp "$ST/score.tone.js" "$DEST/"; cp "$ST/score.layer.mjs" "$DEST/score.mjs" ;;   # score.mjs loads audio/tone.wav + adds SFX
esac
sed -e "s#__SKILL_DIR__#$SKILL#" -e "s#__AUDIO__#$AUDIO#" "$ST/build.sh" > "$DEST/build.sh"
chmod +x "$DEST/build.sh"
cat > "$DEST/delivery.json" <<EOF
{
  "size": "$SIZE",
  "fps": $FPS,
  "audio": "$AUDIO",
  "loop": false
}
EOF
mkdir -p "$DEST/fonts" "$DEST/assets" "$DEST/audio" "$DEST/qa" "$DEST/out" "$DEST/cover"

echo "✓ project at $DEST  (audio: $AUDIO, delivery: $SIZE @ ${FPS}fps)"
echo "  stills:  node $SKILL/scripts/render.mjs $DEST --still 1,3,6 --sheet"
case "$AUDIO" in
  synth) echo "  music:   node $SKILL/scripts/audio.mjs build $DEST/score.mjs" ;;
  tone)  echo "  music:   node $SKILL/scripts/audio.mjs build $DEST/score.tone.js   (samples first: audio.mjs samples salamander)" ;;
  layer) echo "  music:   score.tone.js is built raw to audio/tone.wav, then score.mjs loads it with S.load('audio/tone.wav')" ;;
  none)  echo "  music:   none (silent piece; qa will expect no audio track)" ;;
  file)  echo "  audio:   prepare audio/final.wav, or set AUDIO_FILE to your final mix" ;;
esac
echo "  preview: open the takeone workspace; the monitor serves studio/preview/index.html"
echo "  rebuild: sh $DEST/build.sh   (reads delivery.json; FPS / SIZE / AUDIO / LOOP env still override)"
echo "  score-only: AUDIO_ONLY=1 sh $DEST/build.sh   (rebuild + check audio; picture untouched)"
echo "  remux:  REMUX=1 sh $DEST/build.sh   (rebuild audio and replace out/final.mp4's track; no re-render)"
