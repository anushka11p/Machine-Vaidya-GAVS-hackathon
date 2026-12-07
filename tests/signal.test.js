import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFeatures, buildBaseline, scoreFeatures } from '../public/signal.js';

function tone(hz, amplitude = 0.15, seconds = 3, rate = 16000) {
  return Float32Array.from({ length: rate * seconds }, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / rate));
}

test('a pulse exposes duration and actual dominant frequency', () => {
  const result = extractFeatures(tone(500), 16000);
  assert.equal(result.duration, 3);
  assert.ok(Math.abs(result.dominantHz - 500) < 20);
  assert.ok(result.rms > 0.1 && result.rms < 0.11);
  assert.equal(result.vector.length, 8);
});

test('capture rejects silence, clipping, too short, invalid and unsupported audio', () => {
  assert.throws(() => extractFeatures(new Float32Array(48000), 16000), /quiet/i);
  assert.throws(() => extractFeatures(tone(500, 1.5), 16000), /clip/i);
  assert.throws(() => extractFeatures(tone(500, 0.15, 1), 16000), /3.*45/);
  const bad = tone(500); bad[100] = NaN;
  assert.throws(() => extractFeatures(bad, 16000), /invalid/i);
  assert.throws(() => extractFeatures(tone(500, 0.15, 3, 8000), 8000), /16/);
});

test('normal-only calibration recognizes a changed frequency without fault labels', () => {
  const baseline = buildBaseline([498, 500, 502].map(hz => extractFeatures(tone(hz), 16000)));
  const normal = scoreFeatures(extractFeatures(tone(501), 16000), baseline);
  const changed = scoreFeatures(extractFeatures(tone(1800), 16000), baseline);
  assert.ok(normal.score < 3.5, `normal score ${normal.score}`);
  assert.ok(changed.score >= 3.5, `changed score ${changed.score}`);
  assert.equal(changed.abnormal, true);
  assert.ok(changed.band.length > 0);
});

test('calibration refuses insufficient or malformed feature vectors', () => {
  assert.throws(() => buildBaseline([]), /three|3/i);
  assert.throws(() => buildBaseline([{vector:[NaN]}, {vector:[1]}, {vector:[1]}]), /feature/i);
});
