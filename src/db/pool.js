import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';

let Pool = pg.Pool;

if (env.NODE_ENV === 'test' && env.DATABASE_URL.startsWith('pg-mem://')) {
  const { newDb, DataType } = await import('pg-mem');
  const memoryDb = newDb({ autoCreateForeignKeyIndices: true });
  memoryDb.registerExtension('pgcrypto', () => {});
  // pg-mem converts Buffer parameters to UTF-8. Support PostgreSQL's binary
  // decoder so image round trips preserve the original bytes in tests.
  memoryDb.public.registerFunction({
    name: 'decode', args: [DataType.text, DataType.text], returns: DataType.bytea,
    implementation: (value, encoding) => Buffer.from(value, encoding)
  });
  memoryDb.public.registerFunction({
    name: 'gen_random_uuid',
    returns: DataType.uuid,
    impure: true,
    implementation: randomUUID
  });
  memoryDb.public.registerFunction({
    name: 'pg_advisory_lock',
    args: [DataType.integer],
    returns: DataType.boolean,
    implementation: () => true
  });
  memoryDb.public.registerFunction({
    name: 'pg_advisory_unlock',
    args: [DataType.integer],
    returns: DataType.boolean,
    implementation: () => true
  });
  memoryDb.public.registerFunction({
    name: 'jsonb_typeof',
    args: [DataType.jsonb],
    returns: DataType.text,
    implementation: (value) => {
      if (value === null) return 'null';
      if (Array.isArray(value)) return 'array';
      return typeof value === 'object' ? 'object' : typeof value;
    }
  });
  memoryDb.public.registerOperator({
    operator: '~', left: DataType.text, right: DataType.text,
    returns: DataType.bool, implementation: (value, pattern) => new RegExp(pattern).test(value)
  });
  memoryDb.public.registerOperator({
    operator: '?', left: DataType.jsonb, right: DataType.text,
    returns: DataType.bool,
    implementation: (value, key) => Array.isArray(value) ? value.includes(key)
      : value !== null && typeof value === 'object' ? Object.hasOwn(value, key) : value === key
  });
  memoryDb.public.registerFunction({
    name: 'length', args: [DataType.text], returns: DataType.integer,
    implementation: (value) => value.length
  });
  memoryDb.public.registerFunction({
    name: 'to_char', args: [DataType.timestamptz, DataType.text], returns: DataType.text,
    implementation: (value) => new Date(value).toISOString()
  });
  Pool = memoryDb.adapters.createPg().Pool;
}

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: env.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000
});

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error', error);
});

export function query(text, params) {
  return pool.query(text, params);
}
