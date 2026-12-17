const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { checkPatch } = require('./picomatchPatch');

const fromProject = createRequire(path.resolve('package.json'));

test('the installed matcher and Playwright bundle have the reviewed patch', () => {
  checkPatch(process.cwd());
  assert.ok(fromProject.resolve('playwright'));
});

test('project file globs work and complex repeated groups are refused', () => {
  for (const entry of ['picomatch', 'picomatch/posix']) {
    const match = fromProject(entry);
    assert.ok(match('src/**/*.{js,vue}')('src/views/Home.vue'));
    assert.equal(match('src/**/*.vue')('src/views/Home.css'), false);
    assert.ok(match('assets/!(draft).svg')('assets/icon.svg'));
    assert.ok(match('assets/+(icon).svg')('assets/iconicon.svg'));
    for (const pattern of ['assets/+(red|blue).svg', 'assets/*(red|blue).svg']) {
      assert.throws(() => match.makeRe(pattern), /GHSA-fc5q-39xc-vjpf/);
      assert.throws(() => match.parse(pattern, {maxExtglobRecursion: false}), /GHSA-fc5q-39xc-vjpf/);
    }
  }
});
