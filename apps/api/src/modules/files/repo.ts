import { eq } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { files, type FileRow } from "../../db/schema.ts";

export interface NewFileInput {
  key: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  uploadedBy: string | null;
}

export async function insertFile(input: NewFileInput): Promise<FileRow> {
  const rows = await db.insert(files).values(input).returning();
  const row = rows[0];
  if (!row) throw new Error("文件记录写入失败");
  return row;
}

export async function findFileByKey(key: string): Promise<FileRow | null> {
  const rows = await db.select().from(files).where(eq(files.key, key)).limit(1);
  return rows[0] ?? null;
}
