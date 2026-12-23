WITH paid AS (
    SELECT DISTINCT user_id
    FROM v2_order
    WHERE paid_at >= $1 AND paid_at < $2 AND status IN (3,4) AND total_amount > 0
), first_payers AS (
    SELECT p.user_id FROM paid p WHERE NOT EXISTS (
        SELECT 1 FROM v2_order o WHERE o.user_id=p.user_id
        AND o.paid_at < $1 AND o.status IN (3,4) AND o.total_amount > 0
    )
), registration AS (
    SELECT count(*) registrations,count(p.user_id) converted
    FROM v2_user u LEFT JOIN first_payers p ON u.id=p.user_id
    WHERE u.created_at >= $1 AND u.created_at < $2
), due AS (
    SELECT DISTINCT ON (user_id) user_id, renewed FROM (
        SELECT user_id, due_at, extended_at < $2 AS renewed
        FROM v2_subscription_extension
        WHERE due_at >= $1 AND due_at < LEAST($2,now())
        UNION ALL
        SELECT id,expired_at,false FROM v2_user
        WHERE plan_id IS NOT NULL AND expired_at >= $1 AND expired_at < LEAST($2,now())
    ) t WHERE due_at >= (SELECT min(started_at) FROM v2_ops_epoch)
    ORDER BY user_id, due_at DESC, renewed DESC
)
SELECT r.registrations, r.converted, (SELECT count(*) FROM first_payers) AS first_payers,
    (SELECT count(*) FROM due) AS due,
    (SELECT count(*) FROM due WHERE renewed) AS renewed,
    (SELECT min(started_at) FROM v2_ops_epoch) AS tracking_since,
    (SELECT count(*) FROM v2_user WHERE plan_id IS NOT NULL AND NOT banned
        AND expired_at > now() AND expired_at <= now()+interval '7 days') AS expiring
FROM registration r
