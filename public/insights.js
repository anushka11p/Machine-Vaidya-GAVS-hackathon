import { buildBaseline, THRESHOLD, BAND_LABELS } from './signal.js';

// Owner-facing checks layered on the per-machine baseline. Every rule here is a heuristic for a
// prototype: it explains why a learned "normal" deserves a second look, it never diagnoses a fault.

// Impulsive sound (knocks, clicks, rattles) raises kurtosis and crest factor well above steady machine hum.
// shortcut: fixed demo limits; calibrate against field recordings of healthy machines before deployment.
export const KNOCK_LIMITS = {kurtosis: 6, crestFactor: 8};
export const SETUP_ANSWERS = {
  service: ['recent', 'months', 'long', 'unknown'],
  secondHand: ['no', 'yes', 'unknown'],
  symptoms: ['no', 'yes', 'unknown'],
};

const median = values => {
  const v = [...values].sort((a, b) => a - b);
  return (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2;
};
const timeOf = row => Date.parse(row.capturedAt || row.createdAt);
export const dayKey = value => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(value));

export const normalRows = (state, machine) => state.recordings.filter(r => r.machineId === machine.id && r.mode === machine.mode && r.kind === 'baseline');
const learnedNormal = (state, machine) => {
  const rows = normalRows(state, machine);
  return rows.length >= 3 ? buildBaseline(rows.map(r => r.features)) : null;
};

// Compare one machine's learned normal with identical machines (same type and load) in the workshop.
// Loudness is left out: it depends on where each phone sits. Only the shape of the sound is compared.
export function siblingCheck(state, machine) {
  const group = state.machines.filter(m => !m.demo && m.type === machine.type && m.mode === machine.mode)
    .map(m => ({machine: m, normal: learnedNormal(state, m)})).filter(entry => entry.normal);
  const self = group.find(entry => entry.machine.id === machine.id);
  const others = group.filter(entry => entry !== self);
  if (!self || others.length < 2) return {status: 'few', count: others.length};
  const deviations = BAND_LABELS.map((_, i) => {
    if (i === 0) return 0;
    const values = others.map(entry => entry.normal.center[i]), middle = median(values);
    const spread = Math.max(0.5, 1.4826 * median(values.map(v => Math.abs(v - middle))));
    return Math.min(20, Math.abs(self.normal.center[i] - middle) / spread);
  });
  const top = [...deviations].sort((a, b) => b - a);
  const score = Math.round((top[0] + top[1] + top[2]) / 3 * 100) / 100;
  return {status: score >= THRESHOLD ? 'odd' : 'alike', count: others.length, score, band: BAND_LABELS[deviations.indexOf(top[0])], deviations};
}

// Signs that the recordings used as "normal" may already contain a fault.
export function knockingRounds(state, machine) {
  return normalRows(state, machine).filter(r => r.features.kurtosis >= KNOCK_LIMITS.kurtosis || r.features.crestFactor >= KNOCK_LIMITS.crestFactor).length;
}

// Combines the owner's setup answers, the normal recordings and the sibling comparison into one verdict.
// trusted: nothing found · caution: risk factors only · suspect: a warning sign · checked: a mechanic confirmed it.
export function setupHealth(state, machine) {
  const setup = machine.setup || null, siblings = siblingCheck(state, machine), knocks = knockingRounds(state, machine);
  const signs = [], risks = [];
  if (setup?.symptoms === 'yes') signs.push({key: 'symptoms', text: 'Noise, heat or vibration was noticed at setup'});
  if (knocks) signs.push({key: 'knocks', text: 'Sharp knocks or clicks in {n} normal recording(s)', n: knocks});
  if (siblings.status === 'odd') signs.push({key: 'siblings', text: 'Sounds different from {n} similar machines', n: siblings.count, band: siblings.band});
  if (setup?.service === 'long') risks.push({key: 'service', text: 'Not serviced for over 6 months'});
  if (setup?.service === 'unknown') risks.push({key: 'service', text: 'Last service date not known'});
  if (setup?.secondHand === 'yes') risks.push({key: 'secondHand', text: 'Bought second-hand'});
  const learned = normalRows(state, machine).length >= 3;
  const status = setup?.mechanicChecked ? 'checked' : signs.length ? 'suspect' : risks.length ? 'caution' : !setup ? 'unanswered' : learned ? 'trusted' : 'pending';
  return {status, signs, risks, siblings, knocks, answered: !!setup};
}

// Recording quality gate, run before a recording is scored. backend/signals.py quality_gate mirrors it.
// shortcut: demo limits; calibrate on field recordings before relying on them.
export const GATE = {minRms: 0.002, maxClipping: 0.001, maxUnsteady: 0.6, minLevelRatio: 0.2};

// How much the loudness swings across the recording: steady machine hum stays low, talking or a door bang jumps.
export function unsteadiness(features) {
  const w = (features.waveform || []).filter(Number.isFinite);
  if (w.length < 8) return 0;
  const mean = w.reduce((a, b) => a + b, 0) / w.length;
  if (!mean) return 0;
  return Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length) / mean;
}

export const normalLevel = (state, machine) => {
  const rows = normalRows(state, machine);
  return rows.length >= 3 ? median(rows.map(r => r.features.rms)) : null;
};

// Returns {ok:true} or the reason the owner should record again. Never judges whether the machine sounds different.
export function qualityGate(features, normalRms = null) {
  if (features.rms < GATE.minRms) return {ok: false, key: 'quiet', text: 'Too quiet. Move the phone to the marked spot and check that the machine is running.'};
  if (features.clipping > GATE.maxClipping) return {ok: false, key: 'clipped', text: 'Too loud: the sound is clipping. Move the phone a little farther away.'};
  if (unsteadiness(features) > GATE.maxUnsteady) return {ok: false, key: 'unsteady', text: 'The sound kept changing (talking, a door, or another machine starting). Record again when it is steady.'};
  if (normalRms && features.rms < normalRms * GATE.minLevelRatio) return {ok: false, key: 'not-running', text: 'Much quieter than this machine’s normal sound. Is it running? Check, then record again from the marked spot.'};
  return {ok: true};
}

// Service reminders. Sending is one tap through WhatsApp click-to-chat; automatic sending needs the WhatsApp Business API.
export const SERVICE_INTERVALS = [30, 60, 90, 180];
export function maintenanceDue(machine, now = Date.now()) {
  const plan = machine.maintenance;
  if (!plan?.lastServiceAt || !plan.everyDays) return null;
  const due = Date.parse(plan.lastServiceAt + 'T00:00:00+05:30') + plan.everyDays * 86400000;
  const days = Math.ceil((due - now) / 86400000);
  return {due: new Date(due).toISOString(), days, state: days < 0 ? 'overdue' : days <= 7 ? 'soon' : 'later'};
}

// Indian 10-digit numbers get the 91 country code; anything else is passed through as digits.
export function whatsappLink(phone, text) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
