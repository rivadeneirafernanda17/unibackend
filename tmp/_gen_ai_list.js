const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'models');

const files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'index.js');
const out = [];

for (const f of files) {
  const txt = fs.readFileSync(path.join(dir, f), 'utf8');
  // tableName
  const tm = txt.match(/tableName\s*:\s*['"`]([^'"`]+)['"`]/);
  if (!tm) continue;
  const tableName = tm[1];

  // find property objects that contain autoIncrement: true
  const propRe = /(\w+)\s*:\s*\{([^{}]*?)\}/g;
  let m;
  while ((m = propRe.exec(txt))) {
    const attr = m[1];
    const body = m[2];
    if (!/autoIncrement\s*:\s*true/.test(body)) continue;
    if (!/primaryKey\s*:\s*true/.test(body)) continue;
    const fm = body.match(/field\s*:\s*['"`]([^'"`]+)['"`]/);
    const column = fm ? fm[1] : attr;
    out.push({ file: f, table: tableName, column });
  }
}

// de-dup
const seen = new Set();
const uniq = out.filter(o => {
  const k = o.table + '.' + o.column;
  if (seen.has(k)) return false; seen.add(k); return true;
});

console.log('TABLAS CON PK AUTOINCREMENT EN MODELO:', uniq.length, '\n');
for (const o of uniq.sort((a, b) => a.table.localeCompare(b.table))) {
  console.log(`${o.table.padEnd(26)} ${o.column.padEnd(24)} (${o.file})`);
}
