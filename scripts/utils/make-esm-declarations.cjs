// @ts-check
// Writes a `.d.mts` declaration file beside each `.d.ts` in dist, so that ESM consumers resolve types for the `.mjs` files.
// Relative imports in each copy name the `.mjs` files, as the ESM build does.
const fs = require('fs');
const path = require('path');

const distDir =
  process.env['DIST_PATH'] ?
    path.resolve(process.env['DIST_PATH'])
  : path.resolve(__dirname, '..', '..', 'dist');

async function* walk(dir) {
  for await (const d of await fs.promises.opendir(dir)) {
    const entry = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (entry !== path.join(distDir, 'src')) yield* walk(entry);
    } else if (d.isFile()) yield entry;
  }
}

// A relative module specifier in an import, export, or `import()` type, without an extension.
const SPECIFIER = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]*?)(['"])/g;

function withExtension(file, specifier) {
  if (/\.(m?js|json)$/.test(specifier)) return specifier;
  const target = path.resolve(path.dirname(file), specifier);
  if (fs.existsSync(target + '.d.ts')) return specifier + '.mjs';
  if (fs.existsSync(path.join(target, 'index.d.ts'))) return specifier + '/index.mjs';
  return specifier;
}

async function main() {
  for await (const file of walk(distDir)) {
    if (file.endsWith('.d.ts')) {
      const code = await fs.promises.readFile(file, 'utf8');
      const esm = code
        .replace(SPECIFIER, (_, before, specifier, after) => before + withExtension(file, specifier) + after)
        .replace(/\/\/# sourceMappingURL=(.*)\.d\.ts\.map/, '//# sourceMappingURL=$1.d.mts.map');
      await fs.promises.writeFile(file.replace(/\.d\.ts$/, '.d.mts'), esm, 'utf8');
    } else if (file.endsWith('.d.ts.map')) {
      const map = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      if (typeof map.file === 'string') map.file = map.file.replace(/\.d\.ts$/, '.d.mts');
      await fs.promises.writeFile(file.replace(/\.d\.ts\.map$/, '.d.mts.map'), JSON.stringify(map), 'utf8');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
