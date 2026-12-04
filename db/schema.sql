CREATE TABLE IF NOT EXISTS users (
  wallet_address text PRIMARY KEY,
  telegram_chat_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  nonce text PRIMARY KEY,
  wallet_address text NOT NULL,
  message text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  wallet_address text NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_links (
  code_hash text PRIMARY KEY,
  wallet_address text UNIQUE NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS targets (
  id uuid PRIMARY KEY,
  wallet_address text NOT NULL REFERENCES users ON DELETE CASCADE,
  token text NOT NULL CHECK (token IN ('SOL', 'JUP', 'BONK')),
  currency text NOT NULL CHECK (currency IN ('EUR', 'USD', 'GBP', 'NGN', 'INR', 'JPY', 'BRL', 'CAD')),
  direction text NOT NULL CHECK (direction IN ('sell', 'buy')),
  threshold numeric NOT NULL CHECK (threshold > 0),
  amount text NOT NULL,
  status text NOT NULL DEFAULT 'armed' CHECK (status IN ('armed', 'hit', 'done', 'cancelled')),
  base_usd numeric NOT NULL CHECK (base_usd > 0),
  base_rate numeric NOT NULL CHECK (base_rate > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  sample_version bigint NOT NULL DEFAULT 0,
  match_count integer NOT NULL DEFAULT 0,
  hit_at timestamptz,
  hit_price numeric,
  signature text,
  received text
);

ALTER TABLE targets ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS targets_owner ON targets (wallet_address, created_at DESC);
CREATE INDEX IF NOT EXISTS targets_armed ON targets (token) WHERE status = 'armed';

CREATE TABLE IF NOT EXISTS alert_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target_id uuid NOT NULL REFERENCES targets ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS swap_orders (
  request_id text PRIMARY KEY,
  target_id uuid NOT NULL REFERENCES targets ON DELETE CASCADE,
  message_hash text NOT NULL,
  expected_out text NOT NULL,
  expires_at timestamptz NOT NULL,
  submitted boolean NOT NULL DEFAULT false
);

ALTER TABLE swap_orders ADD COLUMN IF NOT EXISTS transaction text;

CREATE TABLE IF NOT EXISTS market_snapshot (
  id integer PRIMARY KEY CHECK (id = 1),
  data jsonb NOT NULL
);
