-- 信任等级的规则改成可配置，并记录「谁读过哪个主题」。

CREATE TABLE "trust_rules" (
	"level" integer PRIMARY KEY NOT NULL,
	"name" varchar(24) NOT NULL,
	"groups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE TABLE "thread_reads" (
	"user_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"first_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thread_reads_user_id_thread_id_pk" PRIMARY KEY("user_id","thread_id")
);
--> statement-breakpoint

ALTER TABLE "thread_reads" ADD CONSTRAINT "thread_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "thread_reads" ADD CONSTRAINT "thread_reads_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "thread_reads_user_idx" ON "thread_reads" USING btree ("user_id");
--> statement-breakpoint
INSERT INTO "trust_rules" ("level", "name", "groups") VALUES
	(1, '初次参与', '[{"conditions":[{"type":"post_count","value":5}]},{"conditions":[{"type":"received_likes","value":3}]}]'::jsonb);
--> statement-breakpoint
INSERT INTO "trust_rules" ("level", "name", "groups") VALUES
	(2, '稳定贡献', '[{"conditions":[{"type":"post_count","value":25},{"type":"received_likes","value":15},{"type":"account_age_days","value":7}]}]'::jsonb);
--> statement-breakpoint
INSERT INTO "trust_rules" ("level", "name", "groups") VALUES
	(3, '社区中坚', '[{"conditions":[{"type":"post_count","value":100},{"type":"received_likes","value":60},{"type":"account_age_days","value":30}]}]'::jsonb);
