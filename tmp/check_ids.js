require('dotenv').config();
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  await c.connect();
  const r = await c.query("select table_name,column_name,is_identity,column_default from information_schema.columns where table_schema='public' and (is_identity='YES' or column_default like 'nextval%') order by table_name, ordinal_position");
  console.log(JSON.stringify(r.rows, null, 2));
  const t = await c.query("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name");
  console.log('TABLES:' + t.rows.map(x=>x.table_name).join(','));
  await c.end();
})().catch(e=>{console.error('E', e.message); c.end().catch(()=>{}); process.exit(1);});
