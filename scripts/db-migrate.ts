/**
 * Apply supabase/migrations/*.sql to the database, in order, once each.
 *
 *   SUPABASE_DB_URL in .env.local — Supabase dashboard → Connect → "Session pooler" connection string
 *   npm run db:migrate
 *
 * Applied files are recorded in public.schema_migrations, so running it again only applies new ones.
 * (Alternatively paste each file into the SQL editor in the Supabase dashboard.)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

for (const f of ['.env', '.env.local']) if (existsSync(f)) process.loadEnvFile(f);
const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error('Set SUPABASE_DB_URL in .env.local (Supabase dashboard → Connect → Session pooler).');
  process.exit(1);
}

const dir = join(import.meta.dirname, '..', 'supabase', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  // Nobody should read this table through the API
  await client.query('alter table public.schema_migrations enable row level security');
  const done = new Set((await client.query<{ name: string }>('select name from public.schema_migrations')).rows.map((r) => r.name));
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into public.schema_migrations (name) values ($1)', [f]);
      await client.query('commit');
      console.log('applied', f);
      applied++;
    } catch (e) {
      await client.query('rollback');
      console.error('failed', f, '—', (e as Error).message);
      process.exitCode = 1;
      break;
    }
  }
  if (!applied && !process.exitCode) console.log('database is up to date');
} finally {
  await client.end();
}
