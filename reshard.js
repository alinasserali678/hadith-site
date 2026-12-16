const fs = require('fs');
const vm = require('vm');
const FIRST = 150, REST = 500;
const SKIP = new Set(['nawawi', 'qudsi', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah', 'malik']);

function loadJs(path) {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path, 'utf8'), ctx);
  return ctx.window;
}

const cols = loadJs('data/collections.js').HADITH_COLLECTIONS;
for (const c of cols) {
  if (SKIP.has(c.id)) continue;
  const items = [];
  for (let i = 0; i < c.shards; i++) {
    const w = loadJs(`data/${c.id}-${i}.js`);
    items.push(...w.HD[`${c.id}-${i}`].items);
  }
  if (items.length !== c.count) throw new Error(`${c.id}: ${items.length} != ${c.count}`);
  const shards = [];
  let i = 0, size = FIRST;
  while (i < items.length) { shards.push(items.slice(i, i + size)); i += size; size = REST; }
  shards.forEach((part, idx) => {
    const payload = 'window.HD=window.HD||{};window.HD["' + c.id + '-' + idx + '"]=' +
      JSON.stringify({ c: c.id, s: idx, items: part }) + ';';
    fs.writeFileSync(`data/${c.id}-${idx}.js`, payload);
  });
  for (let idx = shards.length; idx < c.shards + 4; idx++) {
    const p = `data/${c.id}-${idx}.js`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  console.log(c.id, items.length, '->', shards.length, 'shards; first bytes', fs.statSync(`data/${c.id}-0.js`).size);
  c.shards = shards.length;
}

const out = 'window.HADITH_COLLECTIONS=' + JSON.stringify(cols, null, 1) + ';\n';
fs.writeFileSync('data/collections.js', out);
console.log('total', cols.reduce((a, c) => a + c.count, 0), 'shards', cols.reduce((a, c) => a + c.shards, 0));
