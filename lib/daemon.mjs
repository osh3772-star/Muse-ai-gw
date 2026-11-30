// daemon.mjs — client for the Muse Ultra Browser raw-CDP daemon.
//
// The daemon speaks NDJSON over a unix socket in the Ultra state dir:
//   -> {"type":"run","script":"..."} | {"type":"status"} | {"type":"stop"}
//   <- {"type":"out"|"err","text":...} ... {"type":"done","code":N}
// Scripts execute inside the daemon process with taskSpace()/claimTaskSpace()
// and a console that streams back here.
//
// Boundary (by design): the gateway NEVER starts or stops the daemon and
// never launches Chrome. If the socket is absent the status is unreachable, with
// next_action=start_daemon — lifecycle belongs to the Ultra supervisor
// (run.sh warm / systemd), because two supervisors fighting over one
// profile is how thread limits and profile corruption happen.

import { connect } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { GwError } from './contract.mjs';

export function defaultStateDir() {
  return process.env.MUSE_ULTRA_STATE_DIR
    || process.env.MUSE_AI_GW_STATE_DIR
    || join(homedir(), '.local', 'share', 'muse-ultra-browser');
}

export function socketPath(stateDir) {
  return join(stateDir, 'cdp-daemon.sock');
}

export class Daemon {
  constructor(stateDir) {
    this.stateDir = stateDir;
    this.sock = socketPath(stateDir);
  }

  get present() { return existsSync(this.sock); }

  // One request per connection (the daemon handles one message per socket).
  _request(msg, { timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      if (!this.present) {
        reject(new GwError('unreachable', 'daemon_down', { socket: this.sock, next_action: 'start_daemon' }));
        return;
      }
      const sock = connect(this.sock);
      let buf = '';
      let out = '';
      let err = '';
      let sent = false;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { sock.destroy(); } catch {}
        const e = new GwError('unreachable', 'daemon_timeout', { outcome: sent ? 'unknown' : 'not_delivered' });
        reject(e);
      }, timeoutMs);
      const fail = (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { sock.destroy(); } catch {}
        if (e instanceof GwError) { reject(e); return; }
        // Classify like the Ultra resend policy: failure before the write
        // means nothing ran (not_delivered); after it, the script may have
        // executed and the outcome is unknown — callers must not blindly
        // re-send (a submitted prompt must never be duplicated).
        reject(new GwError('unreachable', sent ? 'response_lost' : 'daemon_unreachable',
          { outcome: sent ? 'unknown' : 'not_delivered', cause: String(e && e.message || e) }));
      };
      sock.once('error', fail);
      sock.on('data', chunk => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line) continue;
          let m; try { m = JSON.parse(line); } catch { continue; }
          if (m.type === 'out') out += m.text || '';
          else if (m.type === 'err') err += m.text || '';
          else if (m.type === 'done') {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock.end(); } catch {}
            resolve({ code: m.code, out, err });
          }
        }
      });
      sock.on('close', () => fail(new Error('daemon socket closed before done')));
      sock.once('connect', () => {
        sock.write(JSON.stringify(msg) + '\n', () => { sent = true; });
      });
    });
  }

  async status() {
    const r = await this._request({ type: 'status' }, { timeoutMs: 8000 });
    const line = r.out.trim().split('\n').filter(Boolean).pop();
    try { return JSON.parse(line); } catch {
      throw new GwError('unreachable', 'status_unparseable', { raw: r.out.slice(0, 200) });
    }
  }

  // Run a script; returns the text the script printed. Scripts signal
  // structured results by printing one line: %%GW%% <json>
  async run(script, { timeoutMs = 60000 } = {}) {
    const r = await this._request({ type: 'run', script }, { timeoutMs });
    if (r.code !== 0) {
      throw new GwError('script_failed', 'daemon_script_failed', { stderr: r.err.slice(0, 800), stdout: r.out.slice(0, 400) });
    }
    return r.out;
  }

  async runJson(script, opts) {
    const out = await this.run(script, opts);
    const lines = out.split('\n').filter(l => l.startsWith('%%GW%% '));
    if (!lines.length) {
      throw new GwError('script_failed', 'no_result_marker', { stdout: out.slice(0, 400) });
    }
    try { return JSON.parse(lines[lines.length - 1].slice(7)); } catch {
      throw new GwError('script_failed', 'result_unparseable', { stdout: out.slice(0, 400) });
    }
  }
}

// Build a daemon script that works on one persistent page of a named
// space and prints the %%GW%% result of the supplied body. The body runs
// with `page` and `space` in scope and must `return` a JSON-able value.
export function pageScript(spaceName, pageLabel, body) {
  return [
    `const space = await taskSpace(${JSON.stringify(spaceName)});`,
    `const page = await space.page(${JSON.stringify(pageLabel)});`,
    `const __r = await (async (page, space) => { ${body} })(page, space);`,
    `console.log('%%GW%% ' + JSON.stringify(__r === undefined ? null : __r));`,
  ].join('\n');
}
