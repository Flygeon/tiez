-- 浏览量的去重账本：一行 = 一个访客 + 一个主题。
-- view_count 只在「这一行首次插入成功」时 +1，所以重复打开同一个主题不再计数。

CREATE TABLE "thread_views" (
	"thread_id" uuid NOT NULL,
	"viewer_key" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thread_views_thread_id_viewer_key_pk" PRIMARY KEY("thread_id","viewer_key")
);
--> statement-breakpoint
ALTER TABLE "thread_views" ADD CONSTRAINT "thread_views_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;
