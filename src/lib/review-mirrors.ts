import { db } from "@/lib/db";
import { ensureSchema } from "@/lib/schema-runner";
import { editReviewMessage, telegramRequest } from "@/lib/telegram";

type ReviewInput = { title: string; body: string; link: string; aiMode: string };

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS article_review_mirrors (
    article_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    message_id BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (article_id, chat_id)
  )`,
  `CREATE INDEX IF NOT EXISTS article_review_mirrors_message_idx ON article_review_mirrors (chat_id, message_id)`
];

export function ensureMirrorSchema(): Promise<void> {
  return ensureSchema("review_mirrors", STATEMENTS);
}

export async function extraReviewChats(projectId: string, skip: string[]): Promise<string[]> {
  const rows = await db()`
    SELECT value FROM project_settings
    WHERE project_id = ${projectId} AND setting_key = 'review_extra_chat_ids' LIMIT 1
  ` as unknown as Array<{ value: unknown }>;
  let value = rows[0]?.value;
  if (typeof value === "string") {
    try { value = JSON.parse(value) as unknown; } catch { value = []; }
  }
  if (!Array.isArray(value)) return [];
  const blocked = new Set(skip);
  return [...new Set(value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && !blocked.has(item)))].slice(0, 8);
}

export async function sendReviewMirrors(
  projectId: string,
  articleId: string,
  skip: string[],
  payload: Record<string, unknown>
): Promise<void> {
  const chats = await extraReviewChats(projectId, skip);
  if (chats.length === 0) return;
  await ensureMirrorSchema();
  await Promise.allSettled(chats.map(async (chatId) => {
    const sent = await telegramRequest<{ message_id: number; chat: { id: number } }>("sendMessage", { ...payload, chat_id: chatId }, 7_000);
    await db()`
      INSERT INTO article_review_mirrors (article_id, project_id, chat_id, message_id)
      VALUES (${articleId}, ${projectId}, ${String(sent.chat.id)}, ${sent.message_id})
      ON CONFLICT (article_id, chat_id) DO UPDATE SET message_id = EXCLUDED.message_id
    `;
  }));
}

export async function findMirrorArticleId(chatId: string, messageId: number): Promise<string | null> {
  await ensureMirrorSchema();
  const rows = await db()`
    SELECT article_id FROM article_review_mirrors
    WHERE chat_id = ${chatId} AND message_id = ${messageId} LIMIT 1
  ` as unknown as Array<{ article_id: string }>;
  return rows[0]?.article_id || null;
}

export async function closeReviewMirrors(articleId: string, text: string): Promise<void> {
  await ensureMirrorSchema();
  const rows = await db()`
    SELECT chat_id, message_id FROM article_review_mirrors WHERE article_id = ${articleId}
  ` as unknown as Array<{ chat_id: string; message_id: number | string }>;
  await Promise.allSettled(rows.map((row) => telegramRequest("editMessageText", {
    chat_id: row.chat_id,
    message_id: Number(row.message_id),
    text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [] }
  }, 8_000)));
}

export async function refreshReviewMessages(articleId: string, input: ReviewInput, skipChatId: string): Promise<void> {
  await ensureMirrorSchema();
  const sql = db();
  const [primary, mirrors] = await Promise.all([
    sql`SELECT review_chat_id, review_message_id FROM articles WHERE id = ${articleId} LIMIT 1`,
    sql`SELECT chat_id, message_id FROM article_review_mirrors WHERE article_id = ${articleId}`
  ]) as unknown as [
    Array<{ review_chat_id: string | null; review_message_id: number | string | null }>,
    Array<{ chat_id: string; message_id: number | string }>
  ];
  const first = primary[0];
  const targets = [
    ...(first?.review_chat_id && first.review_message_id ? [{ chat_id: first.review_chat_id, message_id: first.review_message_id }] : []),
    ...mirrors
  ].filter((target) => target.chat_id !== skipChatId);
  await Promise.allSettled(targets.map((target) => editReviewMessage(target.chat_id, Number(target.message_id), articleId, input)));
}
