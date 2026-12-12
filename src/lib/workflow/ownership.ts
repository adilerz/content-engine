import { db } from "@/lib/db";

export type OwnershipConflict = { sourceId: string; sourceName: string; connectionName: string };

export async function publishedSourceIds(projectId: string, connectionId: string): Promise<string[]> {
  const rows = await db()`
    SELECT DISTINCT n->>'refId' AS source_id
    FROM graph_connections c
    INNER JOIN graph_versions v ON v.id = c.published_version_id
    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'nodes') AS n
    WHERE c.id = ${connectionId} AND c.project_id = ${projectId}
      AND n->>'kind' = 'source' AND n->>'connectionId' = c.id AND n->>'refId' IS NOT NULL
  ` as unknown as Array<{ source_id: string }>;
  return rows.map((row) => row.source_id);
}

export async function findOwnershipConflicts(
  projectId: string,
  connectionId: string,
  sourceIds: string[]
): Promise<OwnershipConflict[]> {
  if (sourceIds.length === 0) return [];
  const rows = await db()`
    SELECT DISTINCT n->>'refId' AS source_id, s.name AS source_name, c.name AS connection_name
    FROM graph_connections c
    INNER JOIN graph_versions v ON v.id = c.published_version_id
    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot->'nodes') AS n
    LEFT JOIN news_sources s ON s.id = n->>'refId' AND s.project_id = c.project_id
    WHERE c.project_id = ${projectId} AND c.enabled = TRUE AND c.id <> ${connectionId}
      AND n->>'kind' = 'source' AND n->>'connectionId' = c.id
      AND n->>'refId' IN (SELECT jsonb_array_elements_text(${JSON.stringify(sourceIds)}::jsonb))
  ` as unknown as Array<{ source_id: string; source_name: string | null; connection_name: string }>;
  return rows.map((row) => ({
    sourceId: row.source_id,
    sourceName: row.source_name || row.source_id,
    connectionName: row.connection_name
  }));
}

export function ownershipMessage(conflicts: OwnershipConflict[]): string {
  const first = conflicts[0];
  return `منبع «${first.sourceName}» هم‌اکنون توسط Connection «${first.connectionName}» اداره می‌شود؛ هر منبع فقط یک Connection فعال می‌تواند داشته باشد.`;
}
