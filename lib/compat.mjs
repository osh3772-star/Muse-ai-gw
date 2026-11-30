// compat.mjs — daemon contract check (status daemon_incompat).
//
// The gateway depends on a specific daemon surface. Rather than discovering
// a missing method mid-run (after a prompt may already be typed), doctor
// and every ask verify the surface up front against daemon-contract.json:
//   - globals are checked by typeof inside the daemon,
//   - space methods on a probe taskSpace (no page is created for this),
//   - page methods on a throwaway page of the probe space — ONLY when the
//     daemon reports chrome=up; if Chrome is down the page surface is left
//     'unverified' and does not block (the first real page would launch it).
// The probe never navigates anywhere and its space is finished afterwards.

import { readFileSync } from 'node:fs';
import { GwError } from './contract.mjs';

export function loadContract() {
  const url = new URL('./daemon-contract.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

export function probeScript(contract) {
  const s = JSON.stringify(contract.space);
  // taskSpace/claimTaskSpace are AsyncFunction PARAMETERS in the daemon's
  // script runner, not globals — typeof must reference the bare names.
  const globalChecks = contract.globals
    .map(n => `__out.globals[${JSON.stringify(n)}] = typeof ${n};`)
    .join('\n');
  return `
const __out = { globals: {}, space: {}, page: {}, pageChecked: false };
${globalChecks}
const __sp = await taskSpace('gw-compat-probe');
for (const n of ${s}) __out.space[n] = typeof __sp[n];
console.log('%%GW%% ' + JSON.stringify(__out));
`;
}

export function pageProbeScript(contract) {
  const p = JSON.stringify(contract.page);
  return `
const __sp = await taskSpace('gw-compat-probe');
const __pg = await __sp.newPage('probe');
const __out = {};
for (const n of ${p}) __out[n] = typeof __pg[n];
await __sp.finish({});
console.log('%%GW%% ' + JSON.stringify(__out));
`;
}

// Pure verdict over probe data (unit-tested).
export function evaluateCompat(contract, probe, { chromeUp } = {}) {
  const missing = [];
  for (const n of contract.globals) {
    if (!probe || !probe.globals || probe.globals[n] !== 'function') missing.push(`global ${n}`);
  }
  for (const n of contract.space) {
    if (!probe || !probe.space || probe.space[n] !== 'function') missing.push(`space.${n}`);
  }
  let pageState = 'unverified';
  if (chromeUp) {
    if (probe && probe.page) {
      pageState = 'checked';
      for (const n of contract.page) {
        if (probe.page[n] !== 'function') missing.push(`page.${n}`);
      }
    } else {
      pageState = 'unverified';
    }
  }
  return { ok: missing.length === 0, missing, pageState };
}

export async function checkCompat(daemon, status) {
  const contract = loadContract();
  const probe = await daemon.runJson(probeScript(contract), { timeoutMs: 15000 });
  const chromeUp = status && status.chrome === 'up';
  if (chromeUp) {
    try {
      probe.page = await daemon.runJson(pageProbeScript(contract), { timeoutMs: 30000 });
    } catch { probe.page = null; }
  }
  const res = evaluateCompat(contract, probe, { chromeUp });
  return { contract, probe, ...res };
}

export function compatError(res) {
  return new GwError('daemon_incompat', 'daemon_contract_mismatch', {
    missing: res.missing,
    fix: `missing ${res.missing.join(', ')} — align the daemon (meta-muse-ultra/cdp-daemon.mjs) or lib/daemon-contract.json`,
  });
}
