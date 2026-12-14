import test from 'node:test';
import assert from 'node:assert/strict';
import {siblingCheck, setupHealth, dailyRound, checksOnDay, dayKey, recordingQuality, DAILY_TARGET} from '../public/insights.js';

const HOUR = 3600000, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-14T07:00:00Z'); // 12:30 IST
const shape = (odd = false) => [Math.log(0.07), -0.3, odd ? -4 : -1.2, -2.4, -3.1, odd ? -0.8 : -4.5, -6.9, -6.9];
const features = (vector, extra = {}) => ({vector, rms: 0.07, peak: 0.2, clipping: 0, duration: 22, kurtosis: 2, crestFactor: 2.5, ...extra});
const at = ms => new Date(ms).toISOString();

function workshop({looms = 4, oddLoom = false, knock = false} = {}) {
  const machines = Array.from({length: looms}, (_, i) => ({id: `loom-${i}`, name: `Loom ${i}`, type: 'Powerloom', mode: 'standard'}));
  const recordings = [];
  machines.forEach((m, i) => {
    const odd = oddLoom && i === looms - 1;
    for (let r = 0; r < 3; r++) recordings.push({id: `${m.id}-n${r}`, machineId: m.id, mode: 'standard', kind: 'baseline',
      features: features(shape(odd), knock && odd ? {kurtosis: 14, crestFactor: 11} : {}), capturedAt: at(NOW - 6 * DAY + r * 60000)});
  });
  return {machines, recordings, incidents: [], events: []};
}
const check = (state, machine, ms, id) => state.recordings.push({id, machineId: machine, mode: 'standard', kind: 'monitor', features: features(shape()), capturedAt: at(ms), result: {score: 0.2, abnormal: false}});

test('a machine that sounds unlike its identical siblings is flagged, ignoring loudness', () => {
  const state = workshop({oddLoom: true});
  assert.equal(siblingCheck(state, state.machines[0]).status, 'alike');
  const odd = siblingCheck(state, state.machines[3]);
  assert.equal(odd.status, 'odd');
  assert.equal(odd.count, 3);
  assert.equal(odd.deviations[0], 0);
});

test('sibling comparison needs at least two other learned machines of the same type and load', () => {
  const state = workshop({looms: 2});
  assert.deepEqual(siblingCheck(state, state.machines[0]), {status: 'few', count: 1});
  state.machines.push({id: 'pump', name: 'Pump', type: 'Pump', mode: 'standard'});
  assert.equal(siblingCheck(state, state.machines[2]).status, 'few');
});

test('setup verdict separates warning signs, risk factors and a mechanic confirmation', () => {
  const state = workshop({oddLoom: true, knock: true});
  const [healthy, , , odd] = state.machines;
  assert.equal(setupHealth(state, healthy).status, 'unanswered');
  healthy.setup = {service: 'recent', secondHand: 'no', symptoms: 'no', mechanicChecked: false};
  assert.equal(setupHealth(state, healthy).status, 'trusted');
  healthy.setup = {...healthy.setup, secondHand: 'yes'};
  assert.equal(setupHealth(state, healthy).status, 'caution');
  const verdict = setupHealth(state, odd);
  assert.equal(verdict.status, 'suspect');
  assert.deepEqual(verdict.signs.map(s => s.key), ['knocks', 'siblings']);
  odd.setup = {service: 'unknown', secondHand: 'no', symptoms: 'no', mechanicChecked: true};
  assert.equal(setupHealth(state, odd).status, 'checked');
});

test('a live session counts as one check and days follow India time', () => {
  const state = workshop({looms: 1});
  const today = dayKey(NOW);
  state.recordings.push(...[1, 2, 3].map(i => ({id: `w${i}`, machineId: 'loom-0', kind: 'monitor', mode: 'standard', sessionId: 'live-1', features: features(shape()), capturedAt: at(NOW - i * 60000)})));
  check(state, 'loom-0', NOW - HOUR, 'single');
  check(state, 'loom-0', Date.parse('2026-12-13T18:00:00Z'), 'after-midnight-ist'); // 23:30 IST on the 13th
  assert.equal(checksOnDay(state, state.machines[0], today), 2);
});

test('the streak counts complete days and waits for today to finish', () => {
  const state = workshop({looms: 2});
  for (let back = 1; back <= 3; back++) for (const m of state.machines) for (let k = 0; k < DAILY_TARGET; k++) check(state, m.id, NOW - back * DAY + k * HOUR, `${m.id}-${back}-${k}`);
  check(state, 'loom-0', NOW - HOUR, 'today-1');
  let round = dailyRound(state, NOW);
  assert.equal(round.streak, 3);
  assert.equal(round.done, 1);
  assert.equal(round.remaining, 3);
  assert.equal(round.week.at(-1).today, true);
  check(state, 'loom-0', NOW - 30 * 60000, 'today-2');
  check(state, 'loom-1', NOW - 20 * 60000, 'today-3');
  check(state, 'loom-1', NOW - 10 * 60000, 'today-4');
  round = dailyRound(state, NOW);
  assert.equal(round.streak, 4);
  assert.equal(round.remaining, 0);
});

test('days before any machine learned normal never extend the streak', () => {
  const state = workshop({looms: 1});
  assert.equal(dailyRound(state, NOW).streak, 0);
});

test('checks at a different load do not complete the current operating profile', () => {
  const state=workshop({looms:1});
  check(state,'loom-0',NOW,'other-load');state.recordings.at(-1).mode='high';
  assert.equal(checksOnDay(state,state.machines[0],dayKey(NOW)),0);
  assert.equal(dailyRound(state,NOW).done,0);
});

test('persisted daily counts remain available after raw windows leave the UI snapshot',()=>{
  const state=workshop({looms:1});
  state.dailyChecks=[{machineId:'loom-0',mode:'standard',day:dayKey(NOW),count:2},{machineId:'loom-0',mode:'high',day:dayKey(NOW),count:9}];
  assert.equal(checksOnDay(state,state.machines[0],dayKey(NOW)),2);
  assert.equal(dailyRound(state,NOW).remaining,0);
});

test('recording quality flags problems the owner can fix, not sound changes', () => {
  assert.equal(recordingQuality({features: features(shape())}), 'clear');
  assert.equal(recordingQuality({features: features(shape(), {rms: 0.001})}), 'quiet');
  assert.equal(recordingQuality({features: features(shape(), {clipping: 0.01})}), 'clipped');
  assert.equal(recordingQuality({features: features(shape(), {duration: 5})}), 'short');
  assert.equal(recordingQuality({sessionId: 'live', features: features(shape(), {duration: 5})}), 'clear');
});
