-- Conta que deixou de vir do banco. O histórico fica, mas o saldo dela não vale mais.
ALTER TABLE accounts ADD COLUMN removed_at timestamptz;
