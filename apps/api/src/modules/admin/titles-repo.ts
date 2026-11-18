import { asc, eq } from "drizzle-orm";
import { db } from "../../db/client.ts";
import { titles } from "../../db/schema.ts";

/** 头衔表的写入口。读走 apps/api/src/modules/user/titles.ts 的缓存版本。 */
export interface TitleRowData {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  minPosts: number;
  minLikes: number;
  minDays: number;
  priority: number;
  isActive: boolean;
}

export async function listAllTitles(): Promise<TitleRowData[]> {
  return db
    .select({
      id: titles.id,
      slug: titles.slug,
      name: titles.name,
      description: titles.description,
      minPosts: titles.minPosts,
      minLikes: titles.minLikes,
      minDays: titles.minDays,
      priority: titles.priority,
      isActive: titles.isActive,
    })
    .from(titles)
    .orderBy(asc(titles.priority), asc(titles.minPosts));
}

export interface TitleWriteInput {
  slug: string;
  name: string;
  description: string | null;
  minPosts: number;
  minLikes: number;
  minDays: number;
  priority: number;
  isActive: boolean;
}

export async function insertTitle(input: TitleWriteInput): Promise<TitleRowData> {
  const [created] = await db.insert(titles).values(input).returning({
    id: titles.id,
    slug: titles.slug,
    name: titles.name,
    description: titles.description,
    minPosts: titles.minPosts,
    minLikes: titles.minLikes,
    minDays: titles.minDays,
    priority: titles.priority,
    isActive: titles.isActive,
  });
  if (!created) throw new Error("头衔刚建好却读不回来");
  return created;
}

export async function updateTitle(id: string, patch: Partial<TitleWriteInput>): Promise<TitleRowData | null> {
  const rows = await db.update(titles).set(patch).where(eq(titles.id, id)).returning({
    id: titles.id,
    slug: titles.slug,
    name: titles.name,
    description: titles.description,
    minPosts: titles.minPosts,
    minLikes: titles.minLikes,
    minDays: titles.minDays,
    priority: titles.priority,
    isActive: titles.isActive,
  });
  return rows[0] ?? null;
}

export async function deleteTitle(id: string): Promise<boolean> {
  const rows = await db.delete(titles).where(eq(titles.id, id)).returning({ id: titles.id });
  return rows.length > 0;
}