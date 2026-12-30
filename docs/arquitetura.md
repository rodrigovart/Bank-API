# Arquitetura da Bank-API

A Bank-API usa a **arquitetura hexagonal**, também chamada de portas e adaptadores. É da mesma família da Clean Architecture: as regras de negócio ficam no centro e não sabem quem as chama, onde os dados são guardados nem de qual fornecedor eles vêm.

> A leitura da Pluggy, o armazenamento, as rotas, a sincronização e o backup diários existem. Como tudo roda está em [hospedagem.md](hospedagem.md). No Mac, a sincronização roda com `npm run sync`.

## O sistema

```mermaid
flowchart LR
  App["Bank<br>(iPhone)"] --> BFF["Bank-BFF<br>sessão e telas"]
  BFF --> API["Bank-API<br>regras e dados"]
  API --> DB[("Banco de dados")]
  API --> Pluggy["Pluggy<br>(Open Finance)"]
  Pluggy --> Bancos["Bancos"]
```

| Serviço | Responsabilidade | Não faz |
|---|---|---|
| **Bank-BFF** | Login do app e respostas prontas para cada tela | Regra de negócio, armazenamento, Pluggy |
| **Bank-API** | Regras, armazenamento e integrações | Sessão do app, formato de tela |

São dois serviços para que as chaves da Pluggy e os dados fiquem em um que não precisa atender a internet. O custo é ter dois deploys.

## Por dentro

```mermaid
flowchart LR
  subgraph entrada["Adaptadores de entrada"]
    Rotas["routes/"]
    Agenda["tarefa diária"]
  end
  subgraph centro["domain/"]
    Regras["Regras de negócio"]
    Portas["Portas (contratos)"]
    Regras --> Portas
  end
  subgraph saida["Adaptadores de saída"]
    Banco["adapters/database/"]
    AP["adapters/pluggy/"]
  end
  Rotas --> Regras
  Agenda --> Regras
  Banco -. implementa .-> Portas
  AP -. implementa .-> Portas
```

As setas de dependência apontam para o centro. O domínio não importa Fastify, banco nem Pluggy.

| Parte | O que faz | Equivalente no app |
|---|---|---|
| **Rota** | Valida a entrada, chama a regra e responde | View e ViewModel |
| **Domínio** | Regras em TypeScript puro | Core/Models |
| **Porta** | Contrato que o domínio pede, como "buscar os lançamentos de uma conta" | Core/Services |
| **Adaptador de saída** | Cumpre a porta com um banco ou um fornecedor | Core/Persistence |
| **`server.ts` e `commands/`** | Leem o ambiente e ligam cada porta ao seu adaptador | AppContainer |

### Pastas

```
src/
  server.ts          partida e escolha das implementações   (existe)
  app.ts             monta o Fastify e trata os erros       (existe)
  config.ts          lê e valida o ambiente                 (existe)
  routes/            adaptadores de entrada                 (existe)
  commands/          tarefas de linha de comando            (existe)
  domain/            regras e portas                        (existe)
  adapters/
    database/        armazenamento no PostgreSQL            (existe)
    pluggy/          cliente e tradução da Pluggy           (existe)
    backup/          cópia criptografada e restauração      (existe)
test/
```

## Caminho dos dados

Ler e sincronizar são separados. O app nunca espera a Pluggy, e uma falha nela não tira os dados da tela.

```mermaid
sequenceDiagram
  participant T as Tarefa diária
  participant D as Domínio
  participant P as Adaptador da Pluggy
  participant B as Banco de dados
  participant F as Bank-BFF
  T->>D: sincronizar
  D->>P: situação de cada banco
  alt banco conectado
    D->>P: contas, faturas e lançamentos
    P-->>D: dados já no formato do domínio
    D->>B: compara e grava em uma transação
  else precisa reconectar
    D->>B: marca a situação e mantém o que já existe
  end
  F->>D: GET contas ou lançamentos
  D->>B: lê o que está guardado
  D-->>F: dados, situação e hora da última atualização
```

## O que a Pluggy tem de particular

O adaptador resolve estes casos, e o domínio não fica sabendo deles:

| Na Pluggy | No domínio |
|---|---|
| Autorização vencida devolve listas vazias, sem erro | A situação é conferida antes e depois da leitura. Se mudou, a leitura é descartada |
| Toda conexão pessoal se chama "MeuPluggy" | O nome do banco vem da configuração, junto com o `itemId` |
| Lançamento em UTC; vencimento e fechamento da fatura sem fuso | Os dois viram o dia de Brasília, cada um do seu jeito |
| O sinal do valor muda entre conta e cartão | Valor sempre positivo, com `direction` |
| Compra no exterior traz o valor original e o convertido | Usa o convertido. Sem ele, mantém a moeda original |
| `balance` do cartão nem sempre é o limite usado | Limite usado é o total menos o disponível |
| Parcela futura chega como `PENDING` | `billMonth` diz em que fatura ela cai |
| Contas trazem dono e CPF | Não passam do adaptador, e o CPF na descrição é escondido |

## O que a sincronização garante

- **Identificador próprio.** O da Pluggy muda quando o banco é reconectado. O nosso `id` não muda, e é nele que categoria e orçamento vão se apoiar.
- **Mesmo lançamento, mesmo `id`.** A comparação usa o identificador da Pluggy e, no que sobra, dia, valor, sentido, descrição e parcela. O `providerId`, que a documentação recomenda, vem vazio no acesso pessoal. Cada guardado casa uma vez só, porque duas compras iguais no mesmo dia são duas compras.
- **Pendente que é lançado.** Quando a fatura fecha, a parcela pode voltar com outro identificador e outro dia: a pendente traz o da compra, e a lançada, o da cobrança. Com o mesmo nome, valor e parcela, ela continua a mesma. Compra à vista também, se for lançada em até 3 dias. Na dúvida, entra como nova.
- **Nada é apagado.** O que some do banco deixa de aparecer e volta se reaparecer. O que é mais antigo que a leitura fica: saiu da janela da Pluggy, e não do banco.
- **Tudo ou nada.** Cada banco é gravado em uma transação. Falha em um não impede os outros.
- **Uma por vez.** Uma trava do PostgreSQL impede duas sincronizações juntas, e se solta sozinha se o processo morrer.

Limite conhecido: conta que o banco reconectado traz com outro nome entra como conta nova. A antiga ganha `removedAt`: o saldo dela não deve entrar em soma, mas os lançamentos continuam guardados e podem se repetir nas duas.

## O que não é gasto

Pagar a fatura e transferir entre contas próprias saem das somas, senão o mesmo dinheiro contaria duas vezes. A Pluggy marca a transferência pelo documento e o pagamento recebido no cartão. Na conta, a fatura às vezes aparece só como "boleto": ela é achada pelo recebimento de mesmo valor no cartão, em até 3 dias, e precisa parecer um pagamento. Na dúvida, conta como gasto. A conclusão é refeita a cada leitura, junto com ela. Por isso ela lê todos os lançamentos guardados: são poucos milhares, de uma pessoa só. Se um dia pesar, basta limitar o período.

## O que a pessoa escolhe

A API guarda também o que não vem dos bancos: categorias, contas fixas, "usar sempre neste lugar", lançamentos à mão e a categoria de cada lançamento. O app não guarda nada disso.

- **A leitura dos bancos não toca nas escolhas.** Ela corrige valor, dia e descrição. A categoria só é definida quando o lançamento entra pela primeira vez: pela regra do lugar, depois pela conta fixa de mesmo nome e, sem nenhuma, "Despesas eventuais".
- **Uma gravação por vez.** Toda gravação que olha as escolhas pega a mesma trava, inclusive a leitura dos bancos. Entre conferir e gravar nada muda. Há uma pessoa só, e a espera é curta.
- **Repetir não duplica.** O `id` vem de quem cria. Se a resposta se perde, o mesmo pedido pode ir de novo. Com outros dados, a resposta é 409: dizer que salvou esconderia o valor antigo.
- **O lançamento do banco vale mais que o do app.** "Paguei" usa o gasto que já existe ou, sem ele, lança um. Quando o do banco chega, o do app some, senão o gasto contaria duas vezes.
- **O nome igual marca a conta fixa sozinho.** Sem o nome, só um gasto comum de mesmo valor, moeda e conta serve de pagamento.

As somas saem prontas em `/v1/totals`, para uma tela de 12 meses não ler milhares de lançamentos.

## Escolhas

| Escolha | Por quê | O que custa |
|---|---|---|
| Hexagonal, e não MVC | A API vive de integração. Trocar a Pluggy ou testar sem ela não mexe nas regras. E não há View: a resposta é JSON | Mais arquivos do que chamar tudo pela rota |
| Fastify, e não NestJS | Pequeno, com validação por schema e testes sem abrir porta. O NestJS traz decorators e injeção de dependência que um projeto deste tamanho não usa | A organização depende deste documento e da revisão |
| Node roda o TypeScript direto | Sem etapa de compilação. O que é testado é o que vai para produção | Não dá para usar `enum` nem `namespace` |
| `node:test` e Biome | Menos dependências para vigiar | Menos plugins que Jest e ESLint |
| PostgreSQL, e não SQLite | Serve em qualquer hospedagem, inclusive nas que não guardam arquivo | Um serviço a mais para rodar |
| SQL direto com `pg`, e não ORM | Oito tabelas, e a comparação já é feita no domínio | Traduzir as linhas à mão |
| Chave única entre BFF e API | Há um cliente só. A sessão do usuário fica no BFF | Trocar a chave exige mudar os dois serviços |
| Backup em Node, e não `pg_dump` | Mesma imagem, sem outro programa, e a restauração é testada no CI. São poucas tabelas | Tabela nova precisa entrar na lista. O backup falha se ela for esquecida |
| Dinheiro em centavos inteiros | Número quebrado perde centavo em soma | Converter na borda, uma vez só |

## Uma integração nova

1. O domínio ganha a porta, com o nome do que ele precisa, e não o do fornecedor.
2. O adaptador nasce em `adapters/<fornecedor>/` e traduz tipos e erros.
3. `server.ts` liga os dois.
4. O [Bank-Agents](https://github.com/rodrigovart/Bank-Agents) ganha um arquivo em `integrations/`, para a revisão conhecer as regras do fornecedor.
