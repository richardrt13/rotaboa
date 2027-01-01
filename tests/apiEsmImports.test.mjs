import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const apiFiles = readdirSync('api', { withFileTypes: true })
  .flatMap((entry) => entry.isDirectory()
    ? readdirSync(join('api', entry.name), { withFileTypes: true })
      .filter((child) => child.isFile() && child.name.endsWith('.ts'))
      .map((child) => join('api', entry.name, child.name))
    : entry.isFile() && entry.name.endsWith('.ts')
      ? [join('api', entry.name)]
      : []);

test('Vercel API modules use explicit extensions for relative ESM imports', () => {
  for (const file of apiFiles) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\bfrom\s+['"](\.\.?\/[^'"]+)['"]/g)) {
      assert.match(match[1], /\.js$/, `${file} imports ${match[1]} without an ESM extension`);
    }
  }
});

test('public Vercel Serverless Functions in api/ stay within Hobby plan limit of 12', () => {
  const publicFunctions = apiFiles.filter(
    (file) => !file.split(/[\\/]/).some((segment) => segment.startsWith('_')),
  );
  assert.ok(
    publicFunctions.length <= 12,
    `Expected <= 12 Vercel functions, found ${publicFunctions.length}: ${publicFunctions.join(', ')}`,
  );
});
