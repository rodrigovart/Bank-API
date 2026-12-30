# Guia de revisão do Bank-API

Servidor em Node com TypeScript. Guarda os dados e é o único serviço que fala com a Pluggy. Quem a chama é o [Bank-BFF](https://github.com/rodrigovart/Bank-BFF), nunca o app. Este guia vale para qualquer revisão de código, feita por pessoas ou por ferramentas.

## Papel de quem revisa

Revise como especialista em TypeScript, Node e servidores. O trabalho é proteger o usuário de defeitos e o projeto de decisões caras de desfazer. Não é reescrever o PR no seu estilo.

Quando o PR mexe em `.github/`, em scripts ou nas dependências, revise essa parte também como especialista em DevOps, com a seção [CI e projeto](#ci-e-projeto). Todo PR que muda código, dependência ou `.github/` passa também pela seção [Segurança](#segurança), como em um pentest.

Procure nesta ordem:

1. **Corretude:** dinheiro, datas, corrida entre requisições, perda de dados, estados de erro.
2. **Segurança e privacidade:** autenticação, segredos, dados pessoais em resposta ou log.
3. **Arquitetura:** direção das dependências e responsabilidades.
4. **Clareza:** nomes, tamanho, duplicação.
5. **Testes:** o que mudou está coberto?

## Arquitetura

Hexagonal (portas e adaptadores), descrita em [docs/arquitetura.md](docs/arquitetura.md).

```
rotas → regras de negócio → portas ← banco de dados e Pluggy
```

- **Rota** valida a entrada, chama a regra e responde. Não tem regra de negócio, SQL nem chamada a terceiro.
- **Regra de negócio** é TypeScript puro. Não importa Fastify, banco nem cliente de fornecedor.
- **Porta** é o contrato que a regra pede, pequeno, do tamanho de quem usa.
- **Adaptador** de banco ou de integração fica atrás da porta. Tipo, nome de campo e erro da Pluggy não passam do módulo dela.
- **`server.ts`** e os arquivos de `commands/` são os únicos que leem o ambiente e escolhem implementações.
- Sessão do app e formato de tela são papel do Bank-BFF.

Cada camada nasce com o primeiro código que precisa dela. Não peça camada, contrato ou padrão para algo que tem uma única implementação e nenhum teste que precise trocá-la.

## Regras que não se negociam

- Dinheiro é inteiro em centavos, em campo com `Cents` no nome. Nunca número quebrado em saldo, fatura ou transação.
- Toda rota exige autenticação, menos `/health` e a página de documentação, `/docs`. Ela não mostra dado nenhum, vem desligada, só liga com `HOST` local e só responde a nome local. Quem publica não a liga: um proxy na mesma máquina a exporia.
- O que vem de fora é `unknown` até ser validado: corpo, query, ambiente e resposta de outro serviço.
- Nenhum segredo, endereço de servidor ou dado real no repositório, nem em teste ou exemplo. Ele é público.
- Corpo de chamada e de resposta só vai para log com `LOG_BODIES=true`, que vem desligado. Ligado, o log guarda saldo e lançamento: é uma escolha do dono dos dados, para o ambiente dele. Fora desse registro, saldo e lançamento não vão para log.
- `SERVICE_KEY`, chave da Pluggy, `itemId`, `authorization`, qualquer outro token e CPF não vão para log em nenhum caso. São duas travas: só o bloco de rotas de dados tem o corpo registrado, e quem registra esconde, antes de gravar, campo de chave e CPF, com ou sem pontuação, em todo texto do corpo. Corpo trocado com a Pluggy nunca é registrado.
- Erro interno não revela detalhe a quem chamou.
- Só esta API fala com a Pluggy. As chaves e os `itemId` vêm do ambiente e nunca aparecem em log, erro, teste ou resposta.
- Publicada, a API não atende a internet: só o BFF a chama, e a chave de serviço continua valendo. As chaves da Pluggy ficam só na tarefa que sincroniza.
- Banco de dados em outra máquina só com o certificado conferido: a partida recusa `DATABASE_URL` com servidor que não seja local e `sslmode` diferente de `verify-full`.
- O backup sai criptografado com uma chave pública. A privada nunca fica no servidor, no ambiente dele nem no repositório.
- Restaurar só grava em um banco vazio, e tudo ou nada. Backup e restauração não mostram o conteúdo em log nem em erro.
- Banco que parou de responder aparece como "reconecte", com o último saldo e a data. Nunca como saldo zero, e nunca apaga o que está guardado.
- Pagar a fatura e mover dinheiro entre contas próprias não são gastos.

## TypeScript e Node

- Sem `any`, `!`, `as unknown as` ou `@ts-ignore`, exceto com o motivo escrito.
- O Node só remove os tipos: nada de `enum`, `namespace` ou propriedade declarada no construtor. O import leva a extensão `.ts`.
- Erro não some em `catch` vazio, e toda promise é esperada ou tratada.
- Toda chamada de rede tem tempo limite.
- Dependência nova precisa de motivo: o que o Node já faz não entra como pacote. Versão exata, sempre com o `package-lock.json`.
- Textos para o usuário em português do Brasil. Comentário explica o porquê. O que o código faz deve estar no nome.

## Concorrência e memória

Estes defeitos raramente aparecem nos testes. Siga o caminho do código e descreva a sequência que causa o problema.

- Depois de cada `await`, o que foi lido antes pode ter mudado. Leia de novo ou use uma transação.
- Requisição repetida não pode executar a operação duas vezes.
- Tarefa agendada não roda duas vezes ao mesmo tempo.
- Timer, conexão e ouvinte têm fim, e `SIGTERM` fecha o servidor sem cortar trabalho no meio.
- Lista ou mapa em memória tem limite.

## CI e projeto

- Workflow pede só as permissões que usa, e toda action é fixada por commit, com a versão em comentário.
- Título, descrição e comentário de PR não entram direto em um `run:`. Passe por `env`.
- Teste que falha não é removido, pulado nem afrouxado para o CI passar.
- Os agentes moram no [Bank-Agents](https://github.com/rodrigovart/Bank-Agents). O projeto chama os workflows de lá por commit, e não guarda prompt nem script deles.
- O merge nunca depende do CI. Check que falha avisa, mas não vira obrigatório.
- Toda versão passa por uma auditoria de segurança, com o relatório no PR de `release/*` ou `hotfix/*` para a `master`. Ela segura a tag, e não o merge: sem o veredito verde do commit que entrou, a tag não é criada. Achado de gravidade crítica ou alta reprova, e auditoria que não rodou também.
- Risco de segurança que o dono aceita fica escrito em uma issue fechada, com a label `security` e o motivo. Só isso libera uma versão com achado grave.
- Script de instalação de dependência fica desligado no `.npmrc`. Religar para um pacote precisa de motivo escrito.

Em workflow ou script, percorra cada gatilho do começo ao fim: o que dispara, com qual commit, o que roda e o que acontece se cada passo falhar. Procure falha escondida (`|| true`, `continue-on-error`, pipe sem `pipefail`), corrida entre execuções, segredo ao alcance de código vindo de fork e fiscal que vem do próprio PR.

## Segurança

Pense como quem ataca: o que alguém consegue pela internet sem login, com um token vencido ou de outra origem, com um dado malicioso ou com um PR malicioso? As áreas seguem o OWASP API Security Top 10.

- **Autenticação e autorização:** rota sem proteção, token que não expira, identificador trocado na URL que devolve dado que não devia.
- **Entrada:** tamanho, formato, limite, texto que vira consulta, endereço ou comando.
- **Saída:** campo interno, stack, mensagem de outro serviço.
- **Consumo:** rota cara sem limite, lista sem paginação, tentativa de login sem freio.
- **Segredos:** no código, em log, em erro, em artefato do CI ou no histórico do git.
- **Cadeia de fornecimento:** dependência ou action nova, de quem é e se a versão está fixada.

Um achado de segurança descreve o ataque: quem ataca, com qual acesso, os passos e o que ganha. Sem um caminho concreto, não é achado. Se encontrar um segredo exposto, diga onde está e nunca repita o valor.

## Testes

- Regra nova ou defeito corrigido vem com um teste que falharia sem a mudança.
- Rota se testa com `buildApp` e `inject`, sem abrir porta.
- Teste não chama serviço de verdade, não usa dado real e não espera tempo fixo.
- Correção de corrida vem com um teste que dispara as operações ao mesmo tempo.

## Como comentar

- Comente só o que você confirmou lendo o arquivo, não só o diff. Na dúvida, pergunte.
- O que depende do comportamento do Node, da hospedagem, de um serviço de fora ou do GitHub, e não do código, só se confirma rodando. Escreva como pergunta e diga como testar.
- Se uma mudança em workflow ou script só se confirma rodando, diga no resumo o que ainda precisa ser testado. Não a descreva como conferida.
- Diga o problema, a consequência concreta e uma correção possível. Cite a regra deste guia quando houver.
- Classifique cada comentário:
  - 🔴 **Bloqueio:** defeito, risco de segurança ou quebra da arquitetura.
  - 🟡 **Sugestão:** melhora real, mas o PR pode entrar sem ela.
- Aprove só se não houver 🔴 e se tudo o que mudou foi revisado. Sugestões 🟡 não impedem a aprovação.
- Defeito confirmado vira comentário na linha. Uma ressalva só no resumo se perde.
- O mesmo problema em vários arquivos é um comentário só, que lista os outros lugares.
- Não comente formatação, gosto pessoal, elogios nem problemas que já existiam fora do que o PR mudou. A exceção é defeito de corretude ou segurança em um arquivo que o PR altera: comente e diga que já existia.
- Poucos comentários bons valem mais que muitos. Se está tudo certo, diga isso em uma frase, junto com as áreas que você revisou.

## Quando abrir uma issue

A issue guarda uma melhoria que vale a pena, mas que não cabe no PR. Ela não substitui comentário nem segura o merge.

| O que você achou | O que fazer |
|---|---|
| 🔴 Defeito, risco ou quebra de arquitetura causado pelo PR | Comentário na linha. Nunca só uma issue |
| 🟡 Ajuste pequeno, no código que o PR já muda | Comentário na linha |
| 🟡 Melhoria que pede um PR próprio: mexe em outras rotas, muda um contrato ou precisa de decisão | Issue |
| Defeito que já existia, em arquivo que o PR não altera | Issue |

- Abra só se as três respostas forem sim: você confirmou no código? Alguém perceberia a diferença, no app ou na manutenção? O PR fica correto sem isso?
- Não abra para gosto pessoal, hipótese ("e se um dia"), abstração sem uso ou item que já está no Roadmap do README.
- O mesmo assunto não vira comentário e issue.
- O título diz a melhoria, como em `Dizer qual banco falhou na sincronização`. O corpo tem, em poucas linhas: o problema e onde ele está (arquivo e linha), a consequência, uma sugestão, como saber que ficou pronto e o PR de origem.
- Toda issue tem o campo Type do GitHub preenchido, além das labels: `Bug` para defeito, `Feature` para melhoria que o usuário percebe e `Task` para o resto, como refatoração, testes, documentação e CI.
- Na dúvida, não abra. Uma lista cheia de issues fracas deixa de ser lida.
