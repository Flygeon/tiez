-- 打赏通知：收件箱里要能认出一笔打赏，单独的 kind
ALTER TYPE "public"."notify_kind" ADD VALUE IF NOT EXISTS 'reward';
