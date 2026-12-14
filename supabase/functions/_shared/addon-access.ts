// Expansion-state entitlement: base states are always included; others need a live State Pack or the All States Pass.
export const BASE_STATES = ['FL', 'GA', 'NC', 'SC'];
const LIVE = ['active', 'trialing', 'past_due'];
export type Addon = { addon: string; state_code?: string | null; status: string };
export type Access = { all: boolean; states: string[] };

export function countyState(county: string) {
  const m = String(county || '').match(/, ([A-Z]{2})$/);
  return m ? m[1] : 'FL';
}
export function unlockedStates(addons: Addon[] | null | undefined, owner = false): Access {
  const live = (addons ?? []).filter(a => LIVE.includes(a.status));
  return { all: owner || live.some(a => a.addon === 'all_states'),
    states: [...new Set(live.filter(a => a.addon === 'state_pack' && a.state_code).map(a => String(a.state_code).toUpperCase()))] };
}
export function stateUnlocked(state: string, access: Access) {
  const st = String(state || '').toUpperCase();
  return BASE_STATES.includes(st) || access.all || access.states.includes(st);
}
export const countyUnlocked = (county: string, access: Access) => stateUnlocked(countyState(county), access);
