#!/bin/sh
# One-command rebuild of the film + its technical acceptance. SKILL and AUDIO are filled in by scaffold.sh.
# The spec below drives BOTH the render and the checks, so they cannot drift apart:
#   delivery.json → FPS / SIZE / AUDIO / LOOP defaults. It is part of the project, so a manual
#                   rebuild cannot fall back to 16:9 after a vertical export. Env still wins.
#   FPS / SIZE  → render.mjs --fps / --size   and   inspect.mjs qa --expect-fps / --expect-size
#   SCALE=1|2  → delivery pixels = SIZE × SCALE (host injects it as an env var). SIZE stays the
#                logical stage, so ?w/&h=, stageSize() and the 1080-short-side layout never change;
#                render.mjs keeps the supersampled pixels and inspect.mjs scales --expect-size to match.
#   duration    → DUR from timeline.js         →   --expect-duration
#   AUDIO       → synth: score.mjs · tone: score.tone.js · layer: both · file: AUDIO_FILE final mix · none: silent
#                 (anything but none also makes qa require an audio track)
#   LOOP=1      → qa also checks the loop seam
#   DETERMINISM → 1 (default): render.mjs --determinism must pass before the film is rendered; 0 skips it (quick iterations only)
#   TEXTCHECK   → 1 (default): render.mjs --text-check runs BEFORE the film render. Cut / overlapping / bleeding text
#                 blocks the build; declare a deliberate crop in timeline.js ACK_TEXT. Safe-zone / tiny text stay warnings.
#                 0 skips it (not for delivery).
#   BOUNDSCHECK → 1 (default): render.mjs --bounds-check audits canvas / SVG graphics before the film render.
#                 Non-finite coordinates (NaN / Infinity) block; cut / off-frame graphics are warnings — declare a
#                 deliberate bleed in timeline.js ACK_BOUNDS. 0 skips it (quick iterations only).
#   AUDIO_ONLY  → 1: rebuild / validate the audio, print its loudness and stop. No picture render, no text/determinism.
#   REMUX       → 1: rebuild the audio, then replace the audio track of the existing out/final.mp4 with stream copy
#                 (`audio.mjs mux`) and run QA. No picture render; use it for a score / narration fix. Combine with
#                 AUDIO_ONLY=1 to stop after the audio build instead of remuxing.
#   MIXCHECK    → 1: build stems and run `audio.mjs mix` (per-bus separation under narration + duck pumping)
#                 before the render. Off by default; useful for any delivery with a voice bus.
# Extra arguments go to render.mjs and are for quality only:  sh build.sh --subframes 2 --grain 4
# FPS / SIZE / AUDIO / LOOP come from delivery.json; explicit env still wins. Set them as variables
# (FPS=60 sh build.sh), not as flags. To re-render one segment, call render.mjs --start/--duration.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
SKILL="${SKILL:-__SKILL_DIR__}"
SPEC_SIZE=
SPEC_FPS=
SPEC_AUDIO=
SPEC_LOOP=
if [ -f "$HERE/delivery.json" ]; then
  SPECS=$(node "$SKILL/scripts/delivery.mjs" "$HERE" --shell) || {
    echo "✗ delivery.json is invalid: fix it or delete it to fall back to the defaults"; exit 1; }
  eval "$SPECS"
fi
FPS=${FPS:-${SPEC_FPS:-30}}
SIZE=${SIZE:-${SPEC_SIZE:-1920x1080}}
AUDIO=${AUDIO:-${SPEC_AUDIO:-__AUDIO__}}
AUDIO_FILE=${AUDIO_FILE:-audio/final.wav}
LOOP=${LOOP:-${SPEC_LOOP:-0}}
DETERMINISM=${DETERMINISM:-1}
TEXTCHECK=${TEXTCHECK:-1}
BOUNDSCHECK=${BOUNDSCHECK:-1}
MIXCHECK=${MIXCHECK:-0}
AUDIO_ONLY=${AUDIO_ONLY:-0}
REMUX=${REMUX:-0}
[ -n "$SPEC_SIZE" ] && [ "$SIZE" != "$SPEC_SIZE" ] && echo "! SIZE=$SIZE overrides delivery.json ($SPEC_SIZE)"
[ -n "$SPEC_FPS" ] && [ "$FPS" != "$SPEC_FPS" ] && echo "! FPS=$FPS overrides delivery.json ($SPEC_FPS)"
cd "$HERE"

DUR=$(node --input-type=module -e 'import { pathToFileURL } from "node:url"; const m = await import(pathToFileURL(process.argv[1]).href); console.log(m.DUR ?? "")' "$HERE/timeline.js")
# Refuse a conflicting prepared mix before rendering; never silently cut speech to the picture.
node --input-type=module -e '
import { execFileSync } from "node:child_process";
const [raw, fps, mode, file] = process.argv.slice(1), dur = Number(raw);
if (!Number.isFinite(dur) || dur <= 0 || dur > 1200) throw new Error("timeline DUR must be positive and at most 1200 seconds; confirm a duration conflict with the user");
if (mode === "file") {
  const n = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {encoding:"utf8"}).trim());
  if (!Number.isFinite(n) || Math.abs(n - dur) > 1.5 / Number(fps)) throw new Error("prepared audio duration conflicts with timeline; confirm the duration before building (no automatic trimming or speed change)");
}
' "$DUR" "$FPS" "$AUDIO" "$AUDIO_FILE"

for a in "$@"; do case "$a" in
  --fps*|--size*|--out*|--audio*|--start*|--duration*|--dpr*)
    echo "✗ build.sh $a: FPS / SIZE / SCALE are variables here (they also drive the checks): FPS=60 SIZE=1080x1920 SCALE=2 sh build.sh"
    echo "  for a segment or a one-off output, call render.mjs directly"; exit 1;;
esac; done

need() { [ -f "$1" ] || { echo "✗ AUDIO=$AUDIO needs $1 (or set AUDIO=synth|tone|layer|file|none in build.sh)"; exit 1; }; }
ignored() { [ -f "$1" ] && echo "! $1 is ignored (AUDIO=$AUDIO). Delete it, or set AUDIO=layer to use both." || true; }
audio() { node "$SKILL/scripts/audio.mjs" "$@"; }
STEMS=
[ "$MIXCHECK" = 1 ] && STEMS=--stems
case "$AUDIO" in
  synth) need score.mjs; ignored score.tone.js; audio build score.mjs --out audio/music.wav $STEMS ;;
  tone)  need score.tone.js; ignored score.mjs; audio build score.tone.js --out audio/music.wav ;;
  layer) need score.tone.js; need score.mjs
         grep -q "tone\.wav" score.mjs || { echo "✗ AUDIO=layer but score.mjs never loads audio/tone.wav: the Tone layer would be built and then dropped (see assets/starter/score.layer.mjs)"; exit 1; }
         audio build score.tone.js --raw --out audio/tone.wav     # score.mjs loads it: S.load(<project>/audio/tone.wav)
         audio build score.mjs --out audio/music.wav $STEMS ;;
  none)  ignored score.mjs; ignored score.tone.js ;;
  file)  need "$AUDIO_FILE" ;;
  *) echo "✗ AUDIO must be synth | tone | layer | file | none (got '$AUDIO')"; exit 1 ;;
esac

if [ "$MIXCHECK" = 1 ]; then
  case "$AUDIO" in
    synth|layer) audio mix audio/stems || {
      echo "✗ mix health check failed: narration is masked or the ducking moves while the voice is active"; exit 1; } ;;
    *) echo "! MIXCHECK=1: AUDIO=$AUDIO has no stems; skipped" ;;
  esac
fi

if [ "$AUDIO" = file ] && [ -f audio/narration.json ]; then
  node "$SKILL/scripts/narration.mjs" check . --duration "$DUR" --audio "$AUDIO_FILE"
fi

if [ "$AUDIO" = file ]; then FINAL_AUDIO=$AUDIO_FILE; else FINAL_AUDIO=audio/music.wav; fi
if [ "$AUDIO" = none ]; then EXPECT_AUDIO=none; else EXPECT_AUDIO=required; fi
EXPECT="--expect-size $SIZE --expect-fps $FPS --audio $EXPECT_AUDIO"
if [ -n "$DUR" ]; then EXPECT="$EXPECT --expect-duration $DUR"; else echo "! no DUR in timeline.js: duration will not be checked"; fi
[ "$LOOP" = 1 ] && EXPECT="$EXPECT --loop"

# Audio-only / remux iterate on the score or narration without paying for a picture render. Both
# keep the already-rendered picture (stream copy in remux) and still run the technical QA gate.
if [ "$AUDIO_ONLY" = 1 ] || [ "$REMUX" = 1 ]; then
  [ "$AUDIO" = none ] && { echo "✗ AUDIO_ONLY/REMUX need an audio track (AUDIO=none has nothing to build or mux)"; exit 1; }
  audio check "$FINAL_AUDIO" --out qa/audio
  if [ "$REMUX" != 1 ]; then
    echo "✓ audio only: $FINAL_AUDIO (picture untouched)"
    exit 0
  fi
  [ -f out/final.mp4 ] || {
    echo "✗ REMUX=1 needs an existing out/final.mp4: run a full sh build.sh once first, then remux after audio changes"; exit 1; }
  TMP=out/.final-remux.mp4
  rm -f "$TMP"
  audio mux out/final.mp4 "$FINAL_AUDIO" --out "$TMP"
  mv -f "$TMP" out/final.mp4
  echo "✓ remuxed $FINAL_AUDIO into out/final.mp4 (picture stream copied; no re-render)"
  node "$SKILL/scripts/inspect.mjs" qa out/final.mp4 --out qa/final $EXPECT
  exit 0
fi

# Graphics bounds gate: a card / diagram parked outside the frame is invisible in the monitor and
# obvious in the export. Text has its own, stricter gate below.
if [ "$BOUNDSCHECK" = 1 ]; then
  node "$SKILL/scripts/render.mjs" . --size "$SIZE" --bounds-check --out qa/bounds || {
    echo "✗ bounds audit failed: fix qa/bounds.json (non-finite coordinates) or declare a deliberate edge in timeline.js ACK_BOUNDS"; exit 1; }
fi
# Text framing gate: a cut / overlapped / bleeding title is a defect, not a note. Runs before the
# (much slower) film render so a text issue does not burn a full encode.
if [ "$TEXTCHECK" = 1 ]; then
  node "$SKILL/scripts/render.mjs" . --size "$SIZE" --text-check --out qa/text || {
    echo "✗ text framing failed: fix qa/text.json issues (cut / overlap / bleed) or declare a deliberate crop in timeline.js ACK_TEXT"; exit 1; }
fi
# a film that cannot be re-rendered identically cannot be fixed segment by segment: refuse to publish it
if [ "$DETERMINISM" = 1 ]; then node "$SKILL/scripts/render.mjs" . --fps "$FPS" --size "$SIZE" --determinism
else echo "! DETERMINISM=0: determinism not checked (fine for drafts, not for delivery)"; fi
if [ "$AUDIO" = none ]; then
  node "$SKILL/scripts/render.mjs" . --fps "$FPS" --size "$SIZE" --out out/final.mp4 "$@"
else
  node "$SKILL/scripts/render.mjs" . --fps "$FPS" --size "$SIZE" --out out/final.mp4 --audio "$FINAL_AUDIO" "$@"
fi
node "$SKILL/scripts/inspect.mjs" qa out/final.mp4 --out qa/final $EXPECT
