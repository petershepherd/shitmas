-- One lifetime leaderboard: copy every player's best bag from the old daily and weekly boards
-- onto the all-time board. Safe to run more than once; it never lowers a score.
INSERT INTO scores (id, name, score, dist, at, flumes)
SELECT b.id, b.name, b.score, b.dist, b.at, (SELECT MAX(f.flumes) FROM boards f WHERE f.id = b.id)
FROM boards b
WHERE b.rowid = (SELECT t.rowid FROM boards t WHERE t.id = b.id ORDER BY t.score DESC, t.at ASC LIMIT 1)
ON CONFLICT(id) DO UPDATE SET
  name   = CASE WHEN excluded.score > scores.score THEN excluded.name ELSE scores.name END,
  dist   = CASE WHEN excluded.score > scores.score THEN excluded.dist ELSE scores.dist END,
  at     = CASE WHEN excluded.score > scores.score THEN excluded.at   ELSE scores.at   END,
  flumes = MAX(scores.flumes, excluded.flumes),
  score  = MAX(scores.score, excluded.score);
