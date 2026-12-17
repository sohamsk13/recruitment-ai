import pg from "pg";

export const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/attest";

export const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });

export async function rows<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(sql, params as never[]);
  return result.rows as T[];
}

export async function row<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const found = await rows<T>(sql, params);
  return found[0] ?? null;
}

export async function audit(
  orgId: string,
  actor: string,
  action: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await rows(
    `insert into audit_log (org_id, actor, action, entity_type, entity_id, payload)
     values ($1, $2, $3, $4, $5, $6::jsonb)`,
    [orgId, actor, action, entityType, entityId, JSON.stringify(payload)],
  );
}
