-- 审计日志的清理闸门。
--
-- 原来这个函数对 UPDATE 与 DELETE 一律抛异常：审计的价值全在「记录的事真的发生过」，
-- 能被改写就没有证明力。但日志只增不减也不行 —— 一张永远变大的表迟早会拖垮备份
-- 与查询。所以给 DELETE 开一道需要显式开锁的缝：
--
--   set local tiez.audit_purge = 'on';
--
-- 只有清理事务里才会设这个变量，且 set local 随事务结束自动失效。
-- 忘了开锁就删 → 依旧抛异常；开了锁却没在事务里 → 变量根本不存在。
-- UPDATE 仍然永远拒绝：改一条日志比删一条日志更危险，删了至少还知道少了一段区间。
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('tiez.audit_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs 只允许插入，不允许 % 操作', TG_OP;
END;
$$ LANGUAGE plpgsql;