CREATE TABLE banks (
  bank text PRIMARY KEY,
  state text NOT NULL,
  last_updated_at timestamptz,
  synced_at timestamptz
);

-- O source_id é o identificador da Pluggy, que muda quando o banco é reconectado. O id é nosso e não muda:
-- é nele que categoria e orçamento vão se apoiar.
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL UNIQUE,
  bank text NOT NULL REFERENCES banks,
  kind text NOT NULL,
  name text NOT NULL,
  currency text NOT NULL,
  balance_cents bigint,
  limit_cents bigint,
  used_limit_cents bigint,
  CHECK ((kind = 'credit_card') = (balance_cents IS NULL))
);

CREATE TABLE bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts,
  due_day date NOT NULL,
  closing_day date,
  total_cents bigint NOT NULL,
  minimum_payment_cents bigint,
  currency text NOT NULL,
  UNIQUE (account_id, source_id)
);

CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts,
  day date NOT NULL,
  description text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  status text NOT NULL CHECK (status IN ('posted', 'pending')),
  installment_number integer,
  installment_total integer,
  bill_id uuid REFERENCES bills,
  bill_month text,
  -- O banco pode sumir com um lançamento por alguns dias e trazê-lo de volta. Por isso ele não é apagado.
  removed_at timestamptz,
  UNIQUE (account_id, source_id),
  CHECK ((installment_number IS NULL) = (installment_total IS NULL))
);

CREATE INDEX transactions_by_day ON transactions (day DESC, id DESC) WHERE removed_at IS NULL;
