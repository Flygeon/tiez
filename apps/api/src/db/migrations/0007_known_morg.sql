CREATE TABLE "metrics_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"new_threads" integer DEFAULT 0 NOT NULL,
	"new_posts" integer DEFAULT 0 NOT NULL,
	"new_users" integer DEFAULT 0 NOT NULL,
	"active_users" integer DEFAULT 0 NOT NULL,
	"replied_threads" integer DEFAULT 0 NOT NULL,
	"solved_threads" integer DEFAULT 0 NOT NULL,
	"reports_opened" integer DEFAULT 0 NOT NULL,
	"reports_resolved" integer DEFAULT 0 NOT NULL,
	"median_first_reply_minutes" numeric(10, 2),
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
