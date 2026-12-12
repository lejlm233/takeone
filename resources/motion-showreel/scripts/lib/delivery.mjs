// The project's delivery spec: the frame size / fps / audio mode a film is meant to ship at.
// It lives next to timeline.js so a manual `sh build.sh` cannot silently fall back to 16:9
// after an export that was deliberately vertical (2026-11-16: a 1080x1920 phone film was
// rebuilt at 1920x1080 because build.sh's default won over the confirmed spec).
import fs from 'node:fs';
import path from 'node:path';

export const DELIVERY_FILE = 'delivery.json';

/** Find delivery.json for a file inside a project: <proj>/out/x.mp4 → <proj>/delivery.json.
 *  `explicit` = --spec value: a path, or 'none' to switch the lookup off. */
export function findDelivery(media, explicit) {
  if (explicit === 'none' || explicit === false) return null;
  if (typeof explicit === 'string') return path.resolve(explicit);
  const dir = path.dirname(path.resolve(media));
  for (const file of [path.join(dir, DELIVERY_FILE), path.join(dir, '..', DELIVERY_FILE)]) {
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/** Parse and validate delivery.json. Unknown keys are ignored; malformed values throw. */
export function readDelivery(file) {
  if (!file) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${e.message}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${file}: expected a JSON object`);
  const spec = { file };
  if (raw.size != null) {
    const m = /^(\d+)x(\d+)$/.exec(String(raw.size));
    if (!m) throw new Error(`${file}: size must be WxH (e.g. 1080x1920)`);
    const w = +m[1], h = +m[2];
    if (!(w > 0 && h > 0) || w % 2 || h % 2) throw new Error(`${file}: size needs positive even numbers`);
    spec.size = `${w}x${h}`;
  }
  if (raw.fps != null) {
    const fps = +raw.fps;
    if (!(fps > 0 && fps <= 240)) throw new Error(`${file}: fps must be a number from 1 to 240`);
    spec.fps = fps;
  }
  if (raw.audio != null) {
    if (!['synth', 'tone', 'layer', 'file', 'none'].includes(raw.audio)) {
      throw new Error(`${file}: audio must be synth | tone | layer | file | none`);
    }
    spec.audio = raw.audio;
  }
  if (raw.loop != null) spec.loop = !!raw.loop;
  return spec;
}

export function deliveryFor(media, explicit) {
  const file = findDelivery(media, explicit);
  return file ? readDelivery(file) : null;
}
