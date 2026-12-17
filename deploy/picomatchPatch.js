// Local mitigation for GHSA-fc5q-39xc-vjpf until an upstream fix is released.
// Both the npm package and Playwright's bundled copy compile globs here.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const targets = [
  ['picomatch/lib/parse.js', '4e1e05447668aa1e94366c5516a2bcd8f5fff800cc92b1d0cd7d77703b8618c4'],
  ['playwright/lib/matchers/expect.js', '5ef2a695e787386367f4b1e03c79b05100b5526121462b24d7730a731689d941']
];
// Keep repetitions of one fixed literal. Reject other repeated groups before
// creating any regexp tokens, including when callers opt out of upstream checks.
const guard = String.raw`if ((type === 'star' || type === 'plus') && !/^[\w-]+\)/.test(input.slice(state.index + 2))) {
  throw new SyntaxError('Complex repeated extglobs are disabled (GHSA-fc5q-39xc-vjpf)');
}`;

function checkPatch(root, install = false) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const copies = Object.keys(lock.packages).filter(key => /(?:^|\/)node_modules\/(picomatch|playwright)$/.test(key));
  if (copies.length !== 2 || !copies.includes('node_modules/picomatch') || !copies.includes('node_modules/playwright')) {
    throw new Error('The matcher dependency tree changed. Review the upstream advisory and patch targets.');
  }
  for (const [relative, expected] of targets) {
    const modules = path.join(root, 'node_modules');
    // Playwright is optional in a production-only install.
    if (relative.startsWith('playwright/') && !fs.existsSync(path.join(modules, 'playwright'))) continue;
    const filename = path.join(modules, relative);
    const source = fs.readFileSync(filename, 'utf8');
    const anchor = source.match(/^( +)const extglobOpen = \(type, value2?\) => \{$/m);
    if (!anchor) throw new Error('Unrecognized matcher in ' + filename);
    const insertion = '\n' + guard.split('\n').map(line => anchor[1] + '  ' + line).join('\n');
    const offset = anchor.index + anchor[0].length;
    const patched = source.startsWith(insertion, offset);
    const original = patched ? source.slice(0, offset) + source.slice(offset + insertion.length) : source;
    if (createHash('sha256').update(original).digest('hex') !== expected) {
      throw new Error('Unexpected matcher contents. Review before updating the patch for ' + filename);
    }
    if (patched) continue;
    if (!install) throw new Error('Missing picomatch protection in ' + filename + '. Run npm ci.');
    fs.writeFileSync(filename, source.slice(0, offset) + insertion + source.slice(offset));
  }
}

if (require.main === module) {
  checkPatch(process.cwd(), process.argv[2] === '--install');
  console.log('Verified matcher protection for GHSA-fc5q-39xc-vjpf.');
}
module.exports = { checkPatch };
