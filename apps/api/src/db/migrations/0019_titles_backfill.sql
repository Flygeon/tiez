-- 给已有账号回填头衔。
--
-- 新逻辑会在发帖/被赞时写 users.title_id，但老账号不会因为升级就突然发一帖，
-- 于是他们的头衔会一直是空白，直到下一次有人给他们点赞。这里按同一套规则先算一遍。
-- 只动 title_id 为 null 的行：已经有明确选择的不会被覆盖。
WITH stats AS (
  SELECT
    u.id,
    (SELECT count(*) FROM posts p WHERE p.author_id = u.id AND p.state = 'visible') AS posts,
    (SELECT count(*) FROM reactions r JOIN posts p ON p.id = r.post_id WHERE p.author_id = u.id) AS likes,
    floor(extract(epoch FROM (now() - u.created_at)) / 86400)::int AS days
  FROM users u
  WHERE u.title_id IS NULL
)
UPDATE users
SET title_id = (
  SELECT t.id
  FROM titles t, stats s
  WHERE s.id = users.id
    AND t.is_active
    AND t.min_posts <= s.posts
    AND t.min_likes <= s.likes
    AND t.min_days <= s.days
  ORDER BY t.priority DESC, t.min_posts DESC
  LIMIT 1
)
WHERE users.title_id IS NULL;