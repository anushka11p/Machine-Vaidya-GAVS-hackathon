import test from 'node:test';
import assert from 'node:assert/strict';
import {siblingCheck, setupHealth, qualityGate, unsteadiness, normalLevel, maintenanceDue, whatsappLink} from '../public/insights.js';

const DAY = 24 * 3600000;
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

test('quality gate asks to record again for quiet, clipped, unsteady or not-running audio', () => {
  const steady = Array(80).fill(0.07);
  assert.deepEqual(qualityGate(features(shape(), {waveform: steady})), {ok: true});
  assert.equal(qualityGate(features(shape(), {rms: 0.001, waveform: steady})).key, 'quiet');
  assert.equal(qualityGate(features(shape(), {clipping: 0.01, waveform: steady})).key, 'clipped');
  const talking = steady.map((v, i) => i % 10 < 3 ? 0.3 : 0.02);
  assert.ok(unsteadiness({waveform: talking}) > 0.6);
  assert.equal(qualityGate(features(shape(), {waveform: talking})).key, 'unsteady');
  assert.equal(qualityGate(features(shape(), {rms: 0.01, waveform: steady}), 0.07).key, 'not-running');
  assert.equal(qualityGate(features(shape(), {rms: 0.01, waveform: steady})).ok, true);
});

test('normal level is the median loudness of the learned normal recordings', () => {
  const state = workshop({looms: 1});
  assert.ok(Math.abs(normalLevel(state, state.machines[0]) - 0.07) < 1e-9);
  assert.equal(normalLevel({...state, recordings: []}, state.machines[0]), null);
});

test('service reminders count days in India time and flag overdue or due-soon machines', () => {
  const machine = {maintenance: {everyDays: 30, lastServiceAt: '2026-11-10', phone: '98450 12345'}};
  const due = maintenanceDue(machine, NOW);
  assert.equal(due.state, 'overdue');
  assert.equal(due.days, -4);
  assert.equal(maintenanceDue({maintenance: {everyDays: 30, lastServiceAt: '2026-11-18'}}, NOW).state, 'soon');
  assert.equal(maintenanceDue({maintenance: {everyDays: 90, lastServiceAt: '2026-11-18'}}, NOW).state, 'later');
  assert.equal(maintenanceDue({}, NOW), null);
});

test('WhatsApp links add India code to 10-digit numbers and encode the message', () => {
  assert.equal(whatsappLink('98450 12345', 'Loom 07 & oil'), 'https://wa.me/919845012345?text=Loom%2007%20%26%20oil');
  assert.equal(whatsappLink('+44 7700 900123', 'hi'), 'https://wa.me/447700900123?text=hi');
  assert.equal(whatsappLink('', 'hi'), 'https://wa.me/?text=hi');
});
