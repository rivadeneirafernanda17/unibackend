require('dotenv').config();
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const tables = ['daf', 'academico', 'carrera', 'user', 'estudiante', 'evento'];
  for (const t of tables) {
    const r = await c.query(
      "select column_name, data_type from information_schema.columns where table_name = $1 order by ordinal_position",
      [t]
    );
    if (r.rows.length) {
      console.log('== ' + t);
      console.log(r.rows.map((x) => x.column_name + ':' + x.data_type).join(', '));
    } else {
      console.log('== ' + t + ' (no existe)');
    }
  }
  await c.end();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
