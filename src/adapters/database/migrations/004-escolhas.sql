-- O que a pessoa escolhe. A leitura dos bancos não muda nada daqui.
-- `key` é o nome sem acento, maiúscula nem espaço sobrando: "Saúde" e "saude" são o mesmo nome.
CREATE TABLE categories (
  id text PRIMARY KEY,
  name text NOT NULL,
  key text NOT NULL UNIQUE,
  -- O nome do desenho, que só o app conhece.
  symbol text NOT NULL,
  monthly_limit_cents bigint CHECK (monthly_limit_cents > 0),
  position integer NOT NULL
);

-- Sem limite: um limite inventado faria um orçamento de mentira.
INSERT INTO categories (id, name, key, symbol, position) VALUES
  ('groceries', 'Mercado', 'mercado', 'groceries', 0),
  ('restaurants', 'Restaurante', 'restaurante', 'food', 1),
  ('transport', 'Transporte', 'transporte', 'transport', 2),
  ('utilities', 'Contas', 'contas', 'utilities', 3),
  ('health', 'Saúde', 'saude', 'health', 4),
  ('supplies', 'Necessidades', 'necessidades', 'supplies', 5),
  ('entertainment', 'Lazer', 'lazer', 'entertainment', 6),
  ('subscriptions', 'Assinaturas', 'assinaturas', 'subscriptions', 7),
  ('clothing', 'Roupa', 'roupa', 'clothing', 8),
  ('beauty', 'Beleza', 'beleza', 'beauty', 9),
  ('gifts', 'Presentes', 'presentes', 'gifts', 10),
  ('electronics', 'Eletrônicos', 'eletronicos', 'electronics', 11),
  ('rent', 'Aluguel', 'aluguel', 'housing', 12),
  ('education', 'Desenvolvimento', 'desenvolvimento', 'education', 13),
  -- Recebe o que ainda não tem lugar, e por isso não pode ser apagada.
  ('other', 'Despesas eventuais', 'despesas eventuais', 'other', 14);

-- Conta fixa, como o aluguel. `bills`, sem relação com esta, são as faturas dos cartões.
CREATE TABLE recurring_bills (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  key text NOT NULL UNIQUE,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  amount_varies boolean NOT NULL,
  -- Em um mês mais curto, vale o último dia.
  day_of_month integer NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
  category_id text NOT NULL REFERENCES categories,
  -- Sem conta é dinheiro vivo.
  account_id uuid REFERENCES accounts
);

ALTER TABLE transactions
  -- Sem `source_id`, foi lançado à mão. Sem `account_id`, foi em dinheiro vivo.
  ALTER COLUMN source_id DROP NOT NULL,
  ALTER COLUMN account_id DROP NOT NULL,
  ADD COLUMN category_id text NOT NULL DEFAULT 'other' REFERENCES categories,
  -- A escolha da pessoa. Vazio segue o `purpose`.
  ADD COLUMN counts_choice boolean,
  ADD COLUMN recurring_bill_id uuid REFERENCES recurring_bills,
  -- Nasceu de um toque em "paguei": dá lugar ao lançamento de verdade quando ele chega do banco.
  ADD COLUMN is_bill_placeholder boolean NOT NULL DEFAULT false,
  ADD CHECK (source_id IS NULL OR account_id IS NOT NULL),
  ADD CHECK (source_id IS NULL OR NOT is_bill_placeholder);

CREATE INDEX transactions_by_recurring_bill ON transactions (recurring_bill_id) WHERE recurring_bill_id IS NOT NULL;

-- "Usar sempre neste lugar": a categoria em que os próximos lançamentos dele já entram.
CREATE TABLE place_rules (
  place text PRIMARY KEY,
  category_id text NOT NULL REFERENCES categories
);

-- Gastos repetidos que a pessoa disse não serem conta fixa.
CREATE TABLE dismissed_places (place text PRIMARY KEY);
