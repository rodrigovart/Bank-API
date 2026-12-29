# Bank-API

API do [Bank](https://github.com/rodrigovart/Bank), um app de controle de finanças para iPhone. Ela guarda os dados e é o único serviço que vai falar com a Pluggy, que lê os bancos pelo Open Finance.

> **Aviso:** projeto de portfólio, em construção. Este repositório é público: nenhuma chave, endereço de servidor ou dado real entra aqui.

```
Bank (iPhone) → Bank-BFF → Bank-API → banco de dados e Pluggy
```

Hoje existem a base (configuração, `GET /health`, testes e CI) e a leitura dos bancos pela Pluggy, que ainda não é guardada nem exposta em rota.

A arquitetura é a hexagonal (portas e adaptadores). As camadas, o caminho dos dados e o porquê das escolhas estão em [docs/arquitetura.md](docs/arquitetura.md).

## Como rodar

Precisa do Node na versão do [`.nvmrc`](.nvmrc).

```bash
npm ci
cp .env.example .env
npm run dev
curl http://127.0.0.1:3001/health
```

| Comando | O que faz |
|---|---|
| `npm run dev` | Sobe o servidor e reinicia quando um arquivo muda |
| `npm start` | Sobe o servidor |
| `npm test` | Roda os testes |
| `npm run pluggy:check` | Confere a ligação com a Pluggy. Só lê, e mostra situação e quantidades, sem valores |
| `npm run check` | Lint, tipos e testes, como no CI |
| `npm run format` | Formata o código |

O Node roda o TypeScript direto, sem etapa de compilação. O `tsc` só confere os tipos.

## Processo

O fluxo é o gitflow: `feature/*` e `bugfix/*` entram na `develop`, `release/*` e `hotfix/*` entram na `master`. Toda entrada na `master` ganha uma tag com a versão do `package.json`. As regras de código e de revisão estão no [AGENTS.md](AGENTS.md).

Cada PR passa pelo CI e por uma revisão automática. O agente fica no [Bank-Agents](https://github.com/rodrigovart/Bank-Agents), chamado por commit fixado, para que um PR não mude quem o revisa. Ele comenta, mas não trava o merge.

## Roadmap

- [ ] Banco de dados e hospedagem
- [ ] Autenticação do Bank-BFF
- [ ] Contas, cartões e transações
- [x] Leitura dos bancos pela Pluggy
- [ ] Sincronização diária, guardando o que foi lido
