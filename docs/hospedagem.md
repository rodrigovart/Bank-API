# Hospedagem

A API e as tarefas rodam no Google Cloud Run, em São Paulo, com o PostgreSQL no Neon. **A API não atende a internet.** O desenho completo, com o BFF e o guarda de gasto, está no [guia do Bank-BFF](https://github.com/rodrigovart/Bank-BFF/blob/develop/docs/hospedagem.md). Aqui ficam as três peças desta API e como criá-las.

## Peças

As três usam a mesma imagem. Cada uma tem a própria conta de serviço e recebe só o que está na linha dela.

| Peça | Comando | Quem chama | Recebe |
|---|---|---|---|
| Bank-API | O padrão, `node src/server.ts` | Só a conta do Bank-BFF | `DATABASE_URL`, `SERVICE_KEY`, `LOG_BODIES=true` |
| Sincronizar, uma vez por dia | `node src/commands/sync.ts` | O agendador | `DATABASE_URL`, `PLUGGY_*` |
| Backup, uma vez por dia, depois da sincronização | `node src/commands/backup.ts` | O agendador | `DATABASE_URL`, `BACKUP_PUBLIC_KEY`, `BACKUP_DIR` |

- As chaves da Pluggy não chegam à API que responde ao BFF.
- A API não é pública: o Google confere a identidade do BFF, e depois ela confere a `SERVICE_KEY`.
- As duas tarefas terminam com erro quando algo falha. Um alerta por e-mail precisa vigiar isso: backup que parou em silêncio é o mesmo que não ter.
- No Neon, use o endereço **direto**, sem `-pooler`. A trava que impede duas sincronizações juntas é da conexão, e o `-pooler` divide a conexão entre vários.
- O endereço do banco termina com `?sslmode=verify-full`. Sem isso, a partida é recusada.

## Criar do zero

Antes, faça os passos 1 e 2 do [guia do Bank-BFF](https://github.com/rodrigovart/Bank-BFF/blob/develop/docs/hospedagem.md#criar-do-zero): projeto, orçamento, contas, cofre e imagens. Os comandos daqui usam as variáveis `P` e `L` e as funções `conta` e `ler` de lá, na mesma janela do terminal.

### 1. Permissões e imagem

```bash
ler service-key bank-api
for nome in bank-api bank-sincronizar bank-backup; do ler api-database-url $nome; done
for nome in pluggy-client-id pluggy-client-secret pluggy-item-ids; do ler $nome bank-sincronizar; done

VERSAO=0.3.0
IMAGEM_API=$L-docker.pkg.dev/$P/bank/bank-api:$VERSAO
gcloud builds submit https://github.com/rodrigovart/Bank-API --git-source-revision=v$VERSAO \
  --config=construir.yaml --substitutions=_IMAGEM=$IMAGEM_API
```

O `construir.yaml` é o mesmo do guia do Bank-BFF. Ele é lido da pasta atual do seu computador, e não do repositório: rode o comando na pasta onde o salvou.

### 2. API

```bash
gcloud run deploy bank-api --region=$L --image=$IMAGEM_API \
  --service-account=bank-api@$P.iam.gserviceaccount.com \
  --set-secrets=DATABASE_URL=api-database-url:1,SERVICE_KEY=service-key:1 \
  --set-env-vars=LOG_BODIES=true \
  --no-allow-unauthenticated --max-instances=1 --memory=512Mi --cpu=1
gcloud run services add-iam-policy-binding bank-api --region=$L \
  --member=$(conta bank-bff) --role=roles/run.invoker
```

`LOG_BODIES=true` põe saldo e lançamento no log. O que isso expõe, e como desligar, está em [Logs, painel e alerta de erro](https://github.com/rodrigovart/Bank-BFF/blob/develop/docs/hospedagem.md#logs-painel-e-alerta-de-erro).

### 3. Pasta dos backups

A tarefa cria e lê, mas não apaga nem sobrescreve.

```bash
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":90}}]}' > vida.json
gcloud storage buckets create gs://$P-backups --location=$L --uniform-bucket-level-access \
  --public-access-prevention --retention-period=30d
gcloud storage buckets update gs://$P-backups --lifecycle-file=vida.json
for papel in objectCreator objectViewer; do
  gcloud storage buckets add-iam-policy-binding gs://$P-backups \
    --member=$(conta bank-backup) --role=roles/storage.$papel
done
```

### 4. Tarefas

A chave dos backups é a da seção [Backup](#backup).

```bash
CHAVE=$(openssl pkey -in ~/bank-backup.pem -pubout -outform DER | base64 | tr -d '\n')

gcloud run jobs deploy bank-sincronizar --region=$L --image=$IMAGEM_API \
  --service-account=bank-sincronizar@$P.iam.gserviceaccount.com \
  --command=node --args=src/commands/sync.ts --max-retries=1 --task-timeout=10m --memory=512Mi --cpu=1 \
  --set-secrets=DATABASE_URL=api-database-url:1,PLUGGY_CLIENT_ID=pluggy-client-id:1,PLUGGY_CLIENT_SECRET=pluggy-client-secret:1,PLUGGY_ITEM_IDS=pluggy-item-ids:1

gcloud run jobs deploy bank-backup --region=$L --image=$IMAGEM_API \
  --service-account=bank-backup@$P.iam.gserviceaccount.com \
  --command=node --args=src/commands/backup.ts --max-retries=1 --task-timeout=10m --memory=512Mi --cpu=1 \
  --set-secrets=DATABASE_URL=api-database-url:1 \
  --set-env-vars=BACKUP_DIR=/backups,BACKUP_PUBLIC_KEY=$CHAVE \
  --add-volume="name=backups,type=cloud-storage,bucket=$P-backups,mount-options=uid=1000;gid=1000" \
  --add-volume-mount=volume=backups,mount-path=/backups
```

### 5. Agenda

```bash
agendar() {
  gcloud run jobs add-iam-policy-binding $1 --region=$L \
    --member=$(conta bank-agendador) --role=roles/run.invoker
  gcloud scheduler jobs create http $1 --location=$L --schedule="$2" --time-zone=America/Sao_Paulo \
    --http-method=POST --uri="https://run.googleapis.com/v2/projects/$P/locations/$L/jobs/${1}:run" \
    --oauth-service-account-email=bank-agendador@$P.iam.gserviceaccount.com
}
agendar bank-sincronizar "0 6 * * *"
agendar bank-backup "0 7 * * *"
```

`gcloud scheduler jobs run <nome> --location=$L` roda na hora, pelo mesmo caminho de todo dia.

### 6. Alertas

Um avisa que a tarefa falhou, e o outro, que ela nem começou. Troque o e-mail:

```bash
CANAL=$(gcloud beta monitoring channels create --display-name=Bank --type=email \
  --channel-labels=email_address=voce@exemplo.com --format='value(name)')

cat > falhou.json <<JSON
{
  "displayName": "Bank: tarefa falhou", "combiner": "OR", "notificationChannels": ["$CANAL"],
  "conditions": [{
    "displayName": "Sincronizar ou backup terminou com erro",
    "conditionThreshold": {
      "filter": "resource.type=\\"cloud_run_job\\" AND metric.type=\\"run.googleapis.com/job/completed_execution_count\\" AND metric.labels.result=\\"failed\\"",
      "comparison": "COMPARISON_GT", "thresholdValue": 0, "duration": "0s",
      "aggregations": [{ "alignmentPeriod": "300s", "perSeriesAligner": "ALIGN_DELTA" }]
    }
  }]
}
JSON

cat > agendador.json <<JSON
{
  "displayName": "Bank: agendador falhou", "combiner": "OR", "notificationChannels": ["$CANAL"],
  "conditions": [{
    "displayName": "O agendador não conseguiu chamar a tarefa",
    "conditionMatchedLog": { "filter": "resource.type=\\"cloud_scheduler_job\\" AND severity>=ERROR" }
  }],
  "alertStrategy": { "notificationRateLimit": { "period": "3600s" }, "autoClose": "86400s" }
}
JSON

gcloud monitoring policies create --policy-from-file=falhou.json
gcloud monitoring policies create --policy-from-file=agendador.json
```

Para provocar uma falha e ver o alerta chegar, rode o backup com um arquivo que não existe. A tarefa guardada não muda:

```bash
gcloud run jobs execute bank-backup --region=$L --args=src/commands/teste-do-alerta.ts --wait
```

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
