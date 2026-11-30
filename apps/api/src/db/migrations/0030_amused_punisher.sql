-- 条目正文改用 Markdown：body_md 存原文供编辑回填，body_html 仍存渲染并清洗后的结果。
-- 0027–0029 是手写 SQL 只补了 journal、没有 snapshot，drizzle-kit 重新生成时会把它们重复吐出来，故此处只留本条。
ALTER TABLE "entries" ADD COLUMN "body_md" text DEFAULT '' NOT NULL;