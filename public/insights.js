import { buildBaseline, THRESHOLD, BAND_LABELS } from './signal.js';

// Owner-facing checks layered on the per-machine baseline. Every rule here is a heuristic for a
// prototype: it explains why a learned "normal" deserves a second look, it never diagnoses a fault.

export const DAILY_TARGET = 2;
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

// One "check" is a single uploaded or recorded pulse, or one live listening session.
export function checksOnDay(state, machine, day) {
  if(Array.isArray(state.dailyChecks))return state.dailyChecks.find(row=>row.machineId===machine.id&&row.mode===machine.mode&&row.day===day)?.count||0;
  const seen = new Set();
  for (const r of state.recordings) {
    if (r.machineId !== machine.id || r.mode !== machine.mode || r.kind !== 'monitor' || dayKey(timeOf(r)) !== day) continue;
    seen.add(r.sessionId || r.id);
  }
  return seen.size;
}

const readyMachines = state => state.machines.filter(m => !m.demo && normalRows(state, m).length >= 3);

// Daily round: every learned machine checked DAILY_TARGET times. The streak counts complete days in a row.
export function dailyRound(state, now = Date.now()) {
  const machines = readyMachines(state), today = dayKey(now);
  const done = machines.reduce((sum, m) => sum + Math.min(DAILY_TARGET, checksOnDay(state, m, today)), 0);
  const target = machines.length * DAILY_TARGET;
  const learnedDay = m => dayKey(normalRows(state, m).map(timeOf).sort((a, b) => a - b)[2]);
  // A day counts only once at least one machine had learned normal; machines learned later are not owed checks.
  const complete = day => {
    const owed = machines.filter(m => learnedDay(m) <= day);
    return owed.length > 0 && owed.every(m => checksOnDay(state, m, day) >= DAILY_TARGET);
  };
  const days = Array.from({length: 7}, (_, i) => dayKey(now - (6 - i) * 86400000));
  const week = days.map(day => ({day, complete: complete(day), today: day === today}));
  let streak = 0;
  for (let i = complete(today) ? 0 : 1; i < 60; i++) {
    if (!complete(dayKey(now - i * 86400000))) break;
    streak++;
  }
  return {done, target, remaining: Math.max(0, target - done), streak, week, machines: machines.length};
}

// Recording quality the owner can act on: too quiet, clipped or cut short. Spectral change is never a quality fault.
export function recordingQuality(recording) {
  const f = recording.features;
  if (f.clipping > 0.001) return 'clipped';
  if (f.rms < 0.002) return 'quiet';
  if (!recording.sessionId && f.duration < 20) return 'short';
  return 'clear';
}

export function weeklyQuality(state, now = Date.now()) {
  const recent = state.recordings.filter(r => r.kind === 'monitor' && now - timeOf(r) <= 7 * 86400000 && !state.machines.find(m => m.id === r.machineId)?.demo);
  const clear = recent.filter(r => recordingQuality(r) === 'clear').length;
  return {clear, total: recent.length};
}
