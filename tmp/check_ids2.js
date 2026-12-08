require('dotenv').config();
const { Client } = require('pg');
const c = new Client({
  host: 'altaria.proxy.rlwy.net',
  port: 16102,
  database: 'railway',
  user: 'postgres',
  password: 'vdaoAgxRmlCUfXsUDHMWqgtdlvtvlZPW',
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000,
});
c.connect()
  .then(() => c.query(`SELECT table_name,column_name,is_identity,identity_generation,column_default
    FROM information_schema.columns
    WHERE table_schema='public' AND (is_identity='YES' OR column_default LIKE 'nextval%')
    ORDER BY table_name, ordinal_position`))
  .then(r => { console.log('COUNT=' + r.rows.length); console.log(JSON.stringify(r.rows,null,2)); return c.end(); })
  .catch(e => { console.error('E', e.code, e.message); c.end().catch(()=>{}); process.exit(1); });
