import assert from 'node:assert/strict';
import test from 'node:test';
import { readSession, saveSession, forgetSession, touchSessions, SESSION_TTL_MS } from '../src/lib/session.ts';

function storage() {
  const values = new Map();
  return { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key) };
}

test('a new page instance can restore a job and credential before expiry', () => {
  const browser = storage();
  saveSession('profile-admin', 'synthetic-admin', browser, 1000);
  saveSession('analysis', { jobText: 'An engineering job', excluded: ['heading'] }, browser, 1000);
  assert.equal(readSession('profile-admin', browser, 2000), 'synthetic-admin');
  assert.equal(readSession('analysis', browser, 2000).jobText, 'An engineering job');
  assert.equal(readSession('profile-admin', browser, 1000 + SESSION_TTL_MS), null);
  assert.equal(browser.getItem('rolesignal:session:profile-admin'), null);
});

test('activity renews live sessions but cannot revive expired credentials', () => {
  const browser = storage();
  saveSession('profile-admin', 'synthetic-admin', browser, 0);
  touchSessions(browser, SESSION_TTL_MS - 1000);
  assert.equal(readSession('profile-admin', browser, SESSION_TTL_MS + 1000), 'synthetic-admin');
  touchSessions(browser, 3 * SESSION_TTL_MS);
  assert.equal(readSession('profile-admin', browser, 3 * SESSION_TTL_MS), null);
});

test('forget, malformed records and unavailable storage fail closed', () => {
  const browser = storage();
  browser.setItem('rolesignal:session:profile-admin', '{broken');
  assert.equal(readSession('profile-admin', browser, 0), null);
  saveSession('profile-admin', 'synthetic-admin', browser, 0);
  forgetSession('profile-admin', browser);
  assert.equal(readSession('profile-admin', browser, 0), null);
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); },
    removeItem() { throw Error('blocked'); } };
  assert.equal(readSession('profile-admin', blocked, 0), null);
  assert.doesNotThrow(() => saveSession('analysis', {}, blocked, 0));
});
