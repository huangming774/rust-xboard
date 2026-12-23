WITH buckets AS (
    SELECT generate_series(date_trunc($3,$1::timestamptz AT TIME ZONE 'UTC'),
         date_trunc($3,($2::timestamptz - interval '1 second') AT TIME ZONE 'UTC'),
         CASE $3 WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '1 week'
              WHEN 'month' THEN interval '1 month' ELSE interval '1 year' END) AS bucket
), sales AS (
    SELECT date_trunc($3,paid_at AT TIME ZONE 'UTC') AS bucket,
        sum(total_amount)::bigint revenue, count(*) orders
    FROM v2_order WHERE status IN (3,4) AND total_amount > 0 AND paid_at >= $1 AND paid_at < $2
    GROUP BY 1
)
SELECT b.bucket::date AS day, coalesce(s.revenue,0) AS revenue, coalesce(s.orders,0) AS orders
FROM buckets b LEFT JOIN sales s USING(bucket) ORDER BY 1
