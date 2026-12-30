# Hospedagem

O plano é rodar no Google Cloud Run, em São Paulo, com o PostgreSQL no Neon. **Nada está publicado ainda.** O desenho completo, com o BFF e o guarda de gasto, está no [guia do Bank-BFF](https://github.com/rodrigovart/Bank-BFF/blob/develop/docs/hospedagem.md). Aqui ficam as três peças desta API. Os comandos entram quando a conta existir, já testados.

## Peças

As três usam a mesma imagem. Cada uma tem a própria conta de serviço e recebe só o que está na linha dela.

| Peça | Comando | Quem chama | Recebe |
|---|---|---|---|
| Bank-API | O padrão, `node src/server.ts` | Só a conta do Bank-BFF | `DATABASE_URL`, `SERVICE_KEY` |
| Sincronizar, uma vez por dia | `node src/commands/sync.ts` | O agendador | `DATABASE_URL`, `PLUGGY_*` |
| Backup, uma vez por dia, depois da sincronização | `node src/commands/backup.ts` | O agendador | `DATABASE_URL`, `BACKUP_PUBLIC_KEY`, `BACKUP_DIR` |

- As chaves da Pluggy não chegam à API que responde ao BFF.
- A API não é pública: o Google confere a identidade do BFF, e depois ela confere a `SERVICE_KEY`.
- As duas tarefas terminam com erro quando algo falha. Um alerta por e-mail precisa vigiar isso: backup que parou em silêncio é o mesmo que não ter.
- No Neon, use o endereço **direto**, sem `-pooler`. A trava que impede duas sincronizações juntas é da conexão, e o `-pooler` divide a conexão entre vários.
- O endereço do banco termina com `?sslmode=verify-full`. Sem isso, a partida é recusada.

## Backup

O arquivo sai compactado e criptografado com uma chave pública. Só a chave privada o abre, e ela **nunca vai para o servidor**: quem invadir a hospedagem não lê os backups antigos.

Uma vez, no seu computador:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out ~/bank-backup.pem
chmod 600 ~/bank-backup.pem
openssl pkey -in ~/bank-backup.pem -pubout -outform DER | base64 | tr -d '\n'   # BACKUP_PUBLIC_KEY
```

Guarde o `bank-backup.pem` também no gerenciador de senhas. **Sem ele, nenhum backup abre.**

`BACKUP_DIR` é um balde do Cloud Storage montado como pasta, com o usuário 1000, que é o da imagem. O balde precisa de:

- acesso público bloqueado;
- retenção de 30 dias, para nem quem tomar a tarefa conseguir apagar os backups;
- exclusão automática depois de 90 dias.

O backup leva todas as tabelas. Se uma tabela nova for esquecida, ele falha em vez de deixá-la de fora.

### Restaurar

Só em um banco vazio, e tudo ou nada. Se o backup for de uma versão antiga, as mudanças de estrutura que vieram depois são aplicadas.

```bash
createdb bank_restaurado
DATABASE_URL=postgresql://localhost/bank_restaurado npm run restore -- <arquivo> ~/bank-backup.pem
```

Os aparelhos pareados ficam no banco do BFF e não entram no backup: se ele se perder, basta parear de novo.
