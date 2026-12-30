# Bank-API

API do [Bank](https://github.com/rodrigovart/Bank), um app de controle de finanças para iPhone. Ela guarda os dados e é o único serviço que vai falar com a Pluggy, que lê os bancos pelo Open Finance.

> **Aviso:** projeto de portfólio, em construção. Este repositório é público: nenhuma chave, endereço de servidor ou dado real entra aqui.

```
Bank (iPhone) → Bank-BFF → Bank-API → banco de dados e Pluggy
```

Hoje ela lê os bancos pela Pluggy, guarda no PostgreSQL e entrega ao Bank-BFF por rotas protegidas. Roda no Google Cloud, fechada para a internet, com sincronização e backup diários.

A arquitetura é a hexagonal (portas e adaptadores). As camadas, o caminho dos dados e o porquê das escolhas estão em [docs/arquitetura.md](docs/arquitetura.md).

## Como rodar

Precisa do Node na versão do [`.nvmrc`](.nvmrc) e do PostgreSQL 18.

```bash
createdb bank_api
createdb bank_api_test   # usado só pelos testes
npm ci
cp .env.example .env     # e preencha
npm run sync
npm run dev
curl http://127.0.0.1:3001/health
```

| Comando | O que faz |
|---|---|
| `npm run dev` | Sobe o servidor e reinicia quando um arquivo muda |
| `npm start` | Sobe o servidor |
| `npm test` | Roda os testes |
| `npm run sync` | Lê os bancos e guarda. Pode repetir: não duplica |
| `npm run backup` | Guarda uma cópia criptografada do banco de dados. Ver [docs/hospedagem.md](docs/hospedagem.md) |
| `npm run restore -- <arquivo> <chave>` | Recupera um backup em um banco vazio |
| `npm run pluggy:check` | Confere a ligação com a Pluggy. Só lê, e mostra situação e quantidades, sem valores |
| `npm run check` | Lint, tipos e testes, como no CI |
| `npm run format` | Formata o código |

As tabelas são criadas e atualizadas sozinhas, na partida do servidor e da sincronização. Os testes usam `TEST_DATABASE_URL`, ou `postgresql://localhost/bank_api_test` se ela não existir.

## Rotas

Com `DOCS=true` no `.env`, a documentação interativa abre em <http://127.0.0.1:3001/docs>, e o arquivo OpenAPI, em `/docs/json`. Ela é gerada dos schemas das rotas e só liga na própria máquina.

Todas pedem `Authorization: Bearer <SERVICE_KEY>`, menos `/health` e a página `/docs`. Dinheiro em centavos, dias em `AAAA-MM-DD`.

| Rota | Devolve |
|---|---|
| `GET /health` | Se o processo está de pé |
| `GET /v1/banks` | Bancos, situação, última atualização, contas e cartões |
| `GET /v1/transactions?from=&to=` | Lançamentos do período, do mais novo ao mais antigo. `purpose` diz se é comum (`regular`), fatura paga (`card_bill`) ou transferência entre contas próprias (`own_transfer`); só o primeiro é gasto ou entrada. Aceita `accountId`, `limit` (até 500) e `after`, com o `next` da página anterior |
| `POST /v1/transactions/search` | Até 500 lançamentos de todo o histórico, por nome ou categoria. `hasMore` diz se há mais. Só lê: é `POST` para o texto não ir no endereço, que sempre fica nos logs |
| `GET /v1/months` | Os meses com lançamento |
| `GET /v1/totals?from=&to=` | Somas de cada mês, de `AAAA-MM` a `AAAA-MM`, por sentido, moeda, categoria e conta. Só o que entra nas somas |
| `GET /v1/cards/:cardId/bills` | Faturas do cartão |
| `GET /v1/transactions/:id` | Um lançamento e a categoria que o lugar dele já tem |
| `POST /v1/transactions` | Lança à mão. Sem conta (`accountId` nulo) é dinheiro vivo |
| `PUT /v1/transactions/:id/choices` | Categoria, se entra nas somas e "usar sempre neste lugar" |
| `DELETE /v1/transactions/:id` | Apaga o que foi lançado à mão |
| `GET`, `POST /v1/categories`; `PUT`, `DELETE /v1/categories/:id` | Categorias. Apagar pede `moveTo`, a que recebe os lançamentos |
| `GET /v1/place-rules` | A categoria escolhida para cada lugar |
| `GET /v1/recurring-bills?month=` | Contas fixas e o lançamento que pagou cada uma no mês |
| `POST /v1/recurring-bills`; `PUT`, `DELETE /v1/recurring-bills/:id` | Cria, muda e apaga uma conta fixa |
| `PUT /v1/recurring-bills/:id/payment` | Diz se ela está paga no mês atual |
| `GET /v1/recurring-bills/suggestion` | Um gasto que se repete. `POST …/suggestion/dismissal` recusa |

Quem cria escolhe o `id`, um UUID: repetir o pedido não cria outro, e repetir com outros dados responde 409. Toda gravação responde 204. As mensagens de 404, 409 e 422 são para quem usa o app. `bills` são as faturas dos cartões, e `recurring-bills`, as contas fixas.

O Node roda o TypeScript direto, sem etapa de compilação. O `tsc` só confere os tipos.

## Processo

O fluxo é o gitflow: `feature/*` e `bugfix/*` entram na `develop`, `release/*` e `hotfix/*` entram na `master`. Toda entrada na `master` ganha uma tag com a versão do `package.json`, se a auditoria de segurança do PR passou. O relatório dela sai em um comentário no PR da versão. Ela protege contra descuido, e não contra quem já escreve no repositório: mudança em `.github/` em um PR de versão pede leitura com atenção. As regras de código e de revisão estão no [AGENTS.md](AGENTS.md).

Cada PR passa pelo CI, por uma revisão automática e por um QA, que sobe a Bank-API e o Bank-BFF juntos com dados inventados. O QA roda quando a PR abre; para repetir, ponha a label `qa`. Os agentes ficam no [Bank-Agents](https://github.com/rodrigovart/Bank-Agents), chamados por commit fixado, para que um PR não mude quem o revisa. Eles comentam, mas não travam o merge.

## Roadmap

- [x] Banco de dados
- [x] Autenticação do Bank-BFF
- [x] Contas, cartões, faturas e lançamentos
- [x] Categorias, contas fixas e lançamentos à mão
- [x] Backup criptografado e preparação da hospedagem
- [x] Publicação e tarefa diária
- [x] Restauração de um backup vindo da hospedagem, conferida com dados
- [x] Leitura dos bancos pela Pluggy
- [x] Sincronização, guardando o que foi lido
