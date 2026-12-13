import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDshLoopbackCookies } from '../lib/auth/dsh-native-cookie.js';
import { request, withProxy } from './helpers/proxy.mjs';

function writeSecret(dir, byte) {
  const file = join(dir, '.credentials.yaml');
  const secret = Buffer.alloc(32, byte).toString('base64url');
  writeFileSync(file, [
    'version: 1',
    'records:',
    '  client-connection/browser-session:',
    '    kind: grant',
    '    payload:',
    '      version: 1',
    `      secret: ${secret}`,
    '',
  ].join('\n'), { mode: 0o600 });
  // 保证 mtime 变化，避免同一毫秒内写入时命中密钥缓存
  utimesSync(file, new Date(), new Date(Date.now() + 2000));
}

function withTempHome(run) {
  const dir = mkdtempSync(join(tmpdir(), 'porthole-cookie-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  try {
    run(dir);
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('同一 targetPort 复用同一枚 loopback cookie，签名密钥变化时重签', () => {
  withTempHome((dir) => {
    writeSecret(dir, 7);
    const first = getDshLoopbackCookies(46123);
    assert.equal(first.length, 2);
    assert.deepEqual(getDshLoopbackCookies(46123), first);

    writeSecret(dir, 8);
    assert.notDeepEqual(getDshLoopbackCookies(46123), first);
  });
});

test('凭据文件缺失时返回空数组', () => {
  withTempHome(() => {
    assert.deepEqual(getDshLoopbackCookies(46124), []);
  });
});

test('代理的多个请求复用同一枚注入 cookie', async () => {
  await withProxy({}, async ({ port, upstream }) => {
    for (let index = 0; index < 5; index += 1) {
      await request(port, `/asset-${index}.js`);
    }
    const cookies = upstream.seen.map((entry) => entry.headers.cookie);
    assert.equal(cookies.length, 5);
    assert.ok(cookies.every((cookie) => cookie && cookie === cookies[0]));
  });
});
