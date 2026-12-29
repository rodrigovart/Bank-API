-- O que a fonte diz e o que concluímos ficam separados: a conclusão depende de outras contas e é refeita a cada leitura.
ALTER TABLE transactions
  ADD COLUMN source_purpose text NOT NULL DEFAULT 'regular'
    CHECK (source_purpose IN ('regular', 'card_bill', 'own_transfer')),
  ADD COLUMN purpose text NOT NULL DEFAULT 'regular' CHECK (purpose IN ('regular', 'card_bill', 'own_transfer'));
