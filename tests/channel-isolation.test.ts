import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLECTION_NAMES,
  getChannelMetadata,
  getCollectionName,
  getStorageKey,
  resolveAppChannel,
} from '../src/lib/channel.ts';

test('resolveAppChannel defaults to production and maps beta/staging aliases to beta', () => {
  assert.equal(resolveAppChannel(undefined, undefined), 'production');
  assert.equal(resolveAppChannel('', ''), 'production');
  assert.equal(resolveAppChannel('production'), 'production');
  assert.equal(resolveAppChannel('prod'), 'production');
  assert.equal(resolveAppChannel('beta'), 'beta');
  assert.equal(resolveAppChannel('BETA'), 'beta');
  assert.equal(resolveAppChannel('staging'), 'beta');
  assert.equal(resolveAppChannel('preview'), 'beta');
  assert.equal(resolveAppChannel(undefined, 'staging'), 'beta');
  assert.equal(resolveAppChannel(undefined, 'beta'), 'beta');
});

test('Firestore collection names are strictly isolated between beta and production', () => {
  const prodSet = new Set<string>();
  const betaSet = new Set<string>();

  for (const base of COLLECTION_NAMES) {
    const prodCol = getCollectionName(base, 'production');
    const betaCol = getCollectionName(base, 'beta');
    assert.equal(prodCol, base);
    assert.equal(betaCol, `beta_${base}`);
    assert.notEqual(prodCol, betaCol);
    assert.equal(prodCol.startsWith('beta_'), false);
    assert.equal(betaCol.startsWith('beta_'), true);
    prodSet.add(prodCol);
    betaSet.add(betaCol);
  }

  for (const betaCol of betaSet) {
    assert.equal(prodSet.has(betaCol), false, `Collision detected for ${betaCol}`);
  }
});

test('localStorage and sessionStorage keys receive _beta suffix with zero overlap', () => {
  const baseKeys = [
    'itqan_theme',
    'itqan_last_backup_meta_v1',
    'itqan_notified_apk_v_beta',
    'itqan_notified_apk_v_production',
    'itqan_seen_notifs_uid123',
    'active_sub_quiz999',
  ];

  for (const key of baseKeys) {
    const prodKey = getStorageKey(key, 'production');
    const betaKey = getStorageKey(key, 'beta');
    assert.equal(prodKey, key);
    assert.equal(betaKey, `${key}_beta`);
    assert.notEqual(prodKey, betaKey);
    assert.equal(betaKey.endsWith('_beta'), true);
  }
});

test('App identity, release tags, and FCM topics never collide between beta and production', () => {
  const prod = getChannelMetadata('production');
  const beta = getChannelMetadata('beta');

  assert.notEqual(prod.appId, beta.appId);
  assert.notEqual(prod.windowsAppId, beta.windowsAppId);
  assert.notEqual(prod.appName, beta.appName);
  assert.notEqual(prod.releaseTagPrefix, beta.releaseTagPrefix);
  assert.notEqual(prod.prerelease, beta.prerelease);
  assert.notEqual(prod.fcmTopic, beta.fcmTopic);
  assert.notEqual(prod.notificationChannelId, beta.notificationChannelId);

  assert.equal(beta.appId, 'com.itqan.exams.beta');
  assert.equal(prod.appId, 'com.itqan.exams');
  assert.equal(beta.releaseTagPrefix, 'beta-v');
  assert.equal(prod.releaseTagPrefix, 'v');
  assert.equal(beta.prerelease, true);
  assert.equal(prod.prerelease, false);
  assert.equal(beta.fcmTopic.endsWith('_beta_updates'), true);
  assert.equal(prod.fcmTopic.endsWith('_updates'), true);
  assert.equal(prod.fcmTopic.includes('beta'), false);
});
