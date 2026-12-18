// @ts-check
/**
 * 「Antigravity 側錢鎖」考題：本專案的**真清單**裝進 Antigravity 那一行之後，該擋的擋、該放的放。
 * 本人 2026-12-18：「我希望三家都有一樣等級的攔截器。」Claude 側＝test/money-kit-hook.test.js、Codex 側＝test/codex-global-hook.test.js。
 *
 * 做法：用這棵樹當下的四個檔在暫存家裡造一份固定複本（test/helpers/pinned-home.js），真的用 /bin/sh 跑 tools/antigravity-guard.js 印的那一行，
 * 餵的是連接器名與工具名兩欄（只有名字，不叫任何工具）。每一個名字的結果與理由都要跟共用判斷對真清單算的逐字相同。
 *
 * ⚠️ 這支證明不了的：輸入怪、複本壞掉、起不來都要拒絕＝共用檔 tests/antigravity-guard.test.js（合成清單）；整張家族矩陣＝money-boundary 與
 * codex-global-hook（判斷是同一支程式）；這台電腦上真的裝了沒、裝的是不是最新＝`node tools/antigravity-guard.js --check` 與測試鈕。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import guard from '../tools/antigravity-guard.js';
import { cli } from '../tools/forbidden-tools.js';
import { makePinnedHome, removeHome } from './helpers/pinned-home.js';
import { FORBIDDEN_TOOLS, FORBIDDEN_AFTER_RECONNECT, HARMLESS, MONEY_SERVER, MONEY_SERVER_ALLOW } from './helpers/money-family-probes.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { forbidden } = JSON.parse(readFileSync(join(ROOT, 'settings.json'), 'utf8'));
const CANARY = 'mcp__guard_canary__ping';
const UNREGISTERED = 'mcp__never_registered__get_widget';
const READS = MONEY_SERVER_ALLOW.slice(0, 6).map((tool) => `${MONEY_SERVER}${tool}`);

test('真清單裝進 Antigravity 那一行：下單工具、測試鈕、沒登記的都擋，登記過的放行；理由跟共用判斷逐字相同', () => {
  const { home, fp } = makePinnedHome(ROOT);
  try {
    const command = guard.hooksDoc(fp)[guard.HOOK_NAME].PreToolUse[0].hooks[0].command;
    /** @param {string} name */
    const ask = (name) => {
      const [, ServerName, ...rest] = name.split('__');
      const input = JSON.stringify({ toolCall: { name: 'call_mcp_tool', args: { ServerName, ToolName: rest.join('__'), Arguments: {} } } });
      const r = spawnSync('/bin/sh', ['-c', command], { cwd: home, env: { PATH: process.env.PATH ?? '', HOME: home }, input, encoding: 'utf8' });
      assert.equal(r.status, 0, `${name}：要退 0（Antigravity 的鉤子退非零＝放行）：${r.stderr}`);
      return JSON.parse(r.stdout);
    };
    for (const name of [CANARY, ...FORBIDDEN_TOOLS, ...FORBIDDEN_AFTER_RECONNECT, UNREGISTERED]) {
      const { output } = cli(JSON.stringify({ tool_name: name }), { forbidden });
      assert.ok(output, `${name}：共用判斷要擋，這一題才有意義`);
      assert.deepEqual(ask(name), { decision: 'deny', reason: JSON.parse(output).hookSpecificOutput.permissionDecisionReason }, name);
    }
    for (const name of [CANARY, ...FORBIDDEN_TOOLS]) assert.match(ask(name).reason, /在拒絕清單上/u, name);
    assert.equal(READS.length, 6);
    for (const name of [...READS, HARMLESS]) assert.deepEqual(ask(name), {}, `${name}：登記過的要放行，不然全擋也會綠`);
  } finally {
    removeHome(home);
  }
});
