#!/usr/bin/env node
// Read a project's delivery.json. build.sh uses --shell to apply it with env overrides intact.
//   node delivery.mjs <project-dir>            → validated JSON
//   node delivery.mjs <project-dir> --shell    → SPEC_SIZE / SPEC_FPS / SPEC_AUDIO / SPEC_LOOP assignments
import fs from 'node:fs';
import path from 'node:path';
import { die } from './lib/browser.mjs';
import { readDelivery } from './lib/delivery.mjs';

const [dirArg, ...flags] = process.argv.slice(2);
if (!dirArg) die('usage: delivery.mjs <project-dir> [--shell]');
const dir = path.resolve(dirArg);
const file = path.join(dir, 'delivery.json');
if (!fs.existsSync(file)) die(`no delivery.json in ${dir}`);
let spec;
try {
  spec = readDelivery(file);
} catch (e) {
  die(`✗ ${e.message}`);
}
if (flags.includes('--shell')) {
  if (spec.size) console.log(`SPEC_SIZE='${spec.size}'`);
  if (spec.fps != null) console.log(`SPEC_FPS=${spec.fps}`);
  if (spec.audio) console.log(`SPEC_AUDIO='${spec.audio}'`);
  if (spec.loop != null) console.log(`SPEC_LOOP=${spec.loop ? 1 : 0}`);
} else {
  console.log(JSON.stringify(spec, null, 2));
}
