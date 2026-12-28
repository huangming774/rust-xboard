-- Membership: rolling 12-month spend tiers, display-only check-in points, tier discounts and
-- renewal traffic bonuses. Everything stays inert until `membership_enable` is switched on.

CREATE TABLE IF NOT EXISTS v2_member_tier (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(32) NOT NULL,
    -- Minimum paid amount (cents) inside the trailing 365 days.
    min_spend BIGINT NOT NULL CHECK (min_spend >= 0),
    discount_pct SMALLINT NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 50),
    renewal_bonus_gb INTEGER NOT NULL DEFAULT 0 CHECK (renewal_bonus_gb BETWEEN 0 AND 10240),
    color VARCHAR(16) NOT NULL DEFAULT '#94a3b8',
    icon VARCHAR(16) NOT NULL DEFAULT 'seed',
    perks VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Deferred so administrators can reorder thresholds in a single transaction.
    CONSTRAINT uq_member_tier_min_spend UNIQUE (min_spend) DEFERRABLE INITIALLY DEFERRED
);

INSERT INTO v2_member_tier (name, min_spend, discount_pct, renewal_bonus_gb, color, icon, perks)
SELECT * FROM (VALUES
    ('青铜旅人', 0::bigint, 0::smallint, 0, '#b0875f', 'seed', '每日签到抽积分，参与积分排行'),
    ('白银飞行员', 10000::bigint, 3::smallint, 10, '#94a3b8', 'leaf', '购买享 97 折 · 续费加赠 10 GB'),
    ('黄金领航员', 30000::bigint, 5::smallint, 30, '#eab308', 'star', '购买享 95 折 · 续费加赠 30 GB'),
    ('铂金舰长', 80000::bigint, 8::smallint, 60, '#22d3ee', 'crown', '购买享 92 折 · 续费加赠 60 GB'),
    ('钻石星际', 200000::bigint, 12::smallint, 120, '#a855f7', 'gem', '购买享 88 折 · 续费加赠 120 GB')
) AS seed(name, min_spend, discount_pct, renewal_bonus_gb, color, icon, perks)
WHERE NOT EXISTS (SELECT 1 FROM v2_member_tier);

-- Snapshot the tier benefit at checkout so later tier edits never change a placed order.
ALTER TABLE v2_order
    ADD COLUMN IF NOT EXISTS member_tier_id BIGINT REFERENCES v2_member_tier(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS tier_discount_amount BIGINT,
    ADD COLUMN IF NOT EXISTS renewal_bonus_gb INTEGER;

-- Rolling spend lookup: paid orders per user in a time window.
CREATE INDEX IF NOT EXISTS idx_v2_order_member_spend
    ON v2_order (user_id, paid_at)
    WHERE status IN (3, 4);

CREATE TABLE IF NOT EXISTS v2_member_point (
    user_id BIGINT PRIMARY KEY REFERENCES v2_user(id) ON DELETE CASCADE,
    points BIGINT NOT NULL DEFAULT 0 CHECK (points >= 0),
    streak INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    total_checkins INTEGER NOT NULL DEFAULT 0,
    last_checkin DATE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_v2_member_point_rank
    ON v2_member_point (points DESC, updated_at ASC);

CREATE TABLE IF NOT EXISTS v2_member_checkin (
    user_id BIGINT NOT NULL REFERENCES v2_user(id) ON DELETE CASCADE,
    checkin_date DATE NOT NULL,
    points INTEGER NOT NULL CHECK (points >= 0),
    prize_index SMALLINT NOT NULL,
    mode VARCHAR(16) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, checkin_date)
);

CREATE TABLE IF NOT EXISTS v2_member_reward (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES v2_user(id) ON DELETE CASCADE,
    order_id BIGINT NOT NULL UNIQUE REFERENCES v2_order(id) ON DELETE CASCADE,
    tier_name VARCHAR(32) NOT NULL,
    bonus_gb INTEGER NOT NULL CHECK (bonus_gb > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_v2_member_reward_user
    ON v2_member_reward (user_id, created_at DESC);
