// Expansion-state add-on offers and the free state-vote progress bar. Pure functions shared by the app and tests.
export const BASE_STATES = ['FL', 'GA', 'NC', 'SC'];
export const WAVE_GOAL = 100;
export const LIVE_STATUSES = ['active', 'trialing', 'past_due'];
export const PASS_NOTE = 'Future community-voted states unlock automatically at no extra monthly fee, while nationwide BatchData skip-tracing, Twilio outreach, mobile e-signs, and Smart CSV imports remain included in all base plans.';

export function expansionStates(rows) {
  const seen = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const code = String(r?.code ?? r?.state_code ?? '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || BASE_STATES.includes(code)) continue;
    const prev = seen.get(code);
    seen.set(code, {code, name: String(r?.name || prev?.name || code), counties: (prev?.counties || 0) + (Number(r?.counties) || 0)});
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Returns null while no expansion state is active, so both add-ons stay hidden.
export function addonOffers(rows, owned = []) {
  const states = expansionStates(rows);
  if (!states.length) return null;
  const live = (Array.isArray(owned) ? owned : []).filter(o => LIVE_STATUSES.includes(o?.status) && states.some(s => o.addon === 'all_states' || s.code === o.state_code));
  const pass = live.some(o => o.addon === 'all_states');
  const packs = new Set(live.filter(o => o.addon === 'state_pack').map(o => o.state_code));
  return {states, pass, packs: states.filter(s => packs.has(s.code)), packChoices: pass ? [] : states.filter(s => !packs.has(s.code))};
}

export function waveProgress(states, goal = WAVE_GOAL) {
  const pending = (Array.isArray(states) ? states : []).filter(s => s.status !== 'ACTIVE');
  const votes = pending.reduce((n, s) => n + (Number(s.votes) || 0), 0);
  const leader = [...pending].sort((a, b) => (Number(b.votes) || 0) - (Number(a.votes) || 0) || String(a.name).localeCompare(String(b.name)))[0];
  const reached = votes >= goal;
  return {
    votes, goal, pct: Math.round(Math.min(votes, goal) / goal * 100), reached,
    leader: leader && Number(leader.votes) > 0 ? {code: leader.code, name: leader.name, votes: Number(leader.votes)} : null,
    label: reached ? `${votes} votes: next Wave goal of ${goal} reached` : `${votes} of ${goal} votes toward next Wave unlock`,
  };
}

// Expansion-state entitlement for county feeds, morning alerts and state-routed contracts.
export function countyState(county) {
  const m = String(county || '').match(/, ([A-Z]{2})$/);
  return m ? m[1] : 'FL';
}
export function unlockedStates(owned = [], owner = false) {
  const live = (Array.isArray(owned) ? owned : []).filter(o => LIVE_STATUSES.includes(o?.status));
  return {all: owner === true || live.some(o => o.addon === 'all_states'),
    states: [...new Set(live.filter(o => o.addon === 'state_pack' && o.state_code).map(o => String(o.state_code).toUpperCase()))]};
}
export function stateUnlocked(state, access) {
  const st = String(state || '').toUpperCase();
  return BASE_STATES.includes(st) || Boolean(access?.all) || Boolean(access?.states?.includes(st));
}
export function activeBadge(rows) {
  const states = expansionStates(rows);
  return states.length ? 'Active expansion states: ' + states.map(s => s.code).join(', ') : '';
}
