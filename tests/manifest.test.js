import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
test('manifest is a user-triggered MV3 extension with minimal scope', () => {
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json',import.meta.url),'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab','scripting']);
  for (const key of ['host_permissions','optional_host_permissions','background','content_scripts','externally_connectable']) assert.equal(manifest[key], undefined);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.ok(existsSync(resolve('extension',manifest.action.default_popup)));
});
