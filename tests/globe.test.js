import test from 'node:test';
import assert from 'node:assert/strict';
import {frontFaces, holeFaces} from '../challenge/globe.js';

test('globe offers one distinct front-facing hole for each finding in the samples', () => {
  const front=frontFaces().length;
  assert.ok(front>=18);
  for (const n of [0,2,6,18]) {
    const holes=holeFaces(n);
    assert.equal(holes.length,n);
    assert.equal(new Set(holes).size,n);
  }
});
