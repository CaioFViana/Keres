# Auditoria de arquitetura — backlog por ROI

Auditoria do monorepo contra as regras de arquitetura limpa/hexagonal do
repositório, com os achados ranqueados por retorno sobre o esforço
(impacto dividido pelo custo da correção). Este documento é o controle:
cada item só é marcado quando o commit correspondente entra, com o hash
ao lado. Um commit por item, ou por grupo coerente quando indicado no
plano de commits ao final.

## Método e limites

Seis frentes leram corpos de arquivo por área (shared, charon, API,
client, apps secundários, transversal de scripts e testes) e um
sintetizador ranqueou 62 achados sobreviventes após mesclar duplicados.
O verificador adversarial previsto não rodou: recebeu a lista vazia por
limite de tamanho de payload, então nenhum achado foi refutado
adversarialmente e algum pode estar superestimado.

Evidência amostrada, não exaustiva: cerca de 35 corpos de handlers de
sync da API e os corpos de provedores dos apps secundários foram
conferidos por busca e amostragem, não abertos um a um. Dois itens podem
ser decisões intencionais e devem ser confirmados antes de virar
trabalho: o caminho sem operation log do serviço de admin (rank 9) e a
assimetria sqlite-only do charon (rank 52).

O quadro geral é bom: sem imports relativos com `../` no client e na
API, `console` confinado ao logger em quase tudo, dependências pesadas
fora do barrel do shared impostas por teste, tombstone correto no
client e `bun run knip` limpo.

## Como usar este documento

- Ao concluir um item: marcar `[x]`, anotar o hash no log de conclusão
  e commitar o item isolado, com os gates do documento de regras do
  repositório rodados no escopo tocado (formatação, lint, tipos e os
  testes que cobrem a mudança, mais os testes de arquitetura).
- Não enfraquecer teste nem piso para fechar item: corrigir o código.
- Itens marcados como decisão pendente só entram depois de confirmar a
  intenção.

## Temas transversais

1. Erros engolidos viram sucesso vazio: ranks 1, 2, 8, 39, 42, 45, 46.
2. Mapeamento de erro inconsistente vira 500: ranks 3 e 10.
3. Rotas e telas grossas onde os vizinhos são finos: ranks 11, 21, 24,
   25, 26, 27, 29, 55.
4. Lógica duplicada que já diverge: ranks 19, 23, 30, 44, 47, 56, 59.
5. Testes de arquitetura com brechas: ranks 16, 20, 25, 33, 60.
6. Sleeps de relógio real em testes: rank 17.
7. Teto de 600 linhas aplicado só em parte do repo: ranks 13, 14, 15,
   16, 51, 53, 57, 58, 62.

## Quick wins (ranks 1–8)

- [x] 1. `apps/api/src/services/payments/CheckoutService.ts:151` (e :319) —
  `.catch(() => [])` em `listMethods` esconde queda do conector atrás de
  "método indisponível". Logar a falha antes do 400.
- [x] 2. `apps/api/src/services/publication/StoryPublicationService.ts:164` —
  deleções de blob com `.catch(() => undefined)` e limpeza do rollback
  engolida. Logar e expor contagem de órfãos.
- [x] 3. `apps/api/src/services/stories/StoryPermissionService.ts:152` —
  `Error` puro onde o método já usa `AppError` 400/403/409. Lançar
  `AppError` com o status certo em vez de 500.
- [x] 4. `apps/client/src/screens/narrative-elements/scenes/SceneDetailScreen.tsx:30` —
  tela importa tipo de outra tela. Mover o `ParamList` para a navegação.
- [x] 5. `apps/desktop/src/main.ts:321` — `console` direto e mensagens
  em português. Rotear pelo logger do workspace, em inglês.
- [x] 6. `apps/desktop/src/main.ts:786` — `createWindow()` flutuante sem
  catch. Aguardar/tratar e mostrar a mensagem de build que já existe.
- [x] 7. `scripts/move-files.ts:12` — importa `typescript` sem declarar.
  Declarar a devDependency no workspace raiz.
- [x] 8. `scripts/generate-map-icon-paths.ts:27` — ícone falho vira
  branco em silêncio. Coletar falhas e sair com código 1, como o
  gerador irmão.

## Alto impacto, esforço médio (ranks 9–12)

- [x] 9. `apps/api/src/services/admin/AdminStoryService.ts:246` — escrita
  na tabela de histórias fora do serviço de sync dono, sem operation
  log, fora de transação. Escrever via handler de sync dono, em
  transação com versão e log. **Decisão pendente: confirmar intenção.**
- [x] 10. `apps/api/src/services/entity-sync-handlers/CharacterSyncHandler.ts:31`
  (e cerca de 30 handlers) — duplicidade lança `Error` puro em vez de
  `SyncConflictError`; vira 500 e derruba o lote. Lançar o erro tipado.
- [x] 11. `apps/api/src/modules/auth/auth.route.ts:291` — rota orquestra
  conta, códigos de recuperação, termos e token sem transação única.
  Mover para um serviço transacional.
- [x] 12. `apps/client/src/services/storymanagement/notes-tags-comments/FavoriteService.ts:267` —
  hard-delete/update sem `recordLocalOperation`. Tombstone via helper
  de soft-delete que registra a operação.

## Backlog ranqueado completo (13–62)

### Arquivos grandes e teto de linhas

- [x] 13. `apps/desktop/src/main.ts:289` — shell Electron de 805 linhas
  misturando janela, captura, smoke test, vault e IPC de mídia.
  Extrair módulos por responsabilidade.
- [x] 14. `packages/shared/graphs/timeline/storyTimelineLayout.ts:1` —
  724 linhas num módulo só. Separar constantes e geometria.
- [x] 15. `packages/shared/manuscript/compile/export/manuscriptCompiler.ts:1` —
  675 linhas: modelo de blocos junto dos compiladores linear/gamebook.
  Separar os dois.
- [x] 16. `packages/shared/manuscript/reader/readerApp.ts:1` — 667
  linhas de engine em string sem tipos, com o teto de 600 sem
  fiscalização fora de client/charon/scripts. Extrair fonte tipada e
  impor o teto no CI para o shared.
- [x] 51. `packages/charon/client/Push.ts:91` — 782 linhas; irmãos
  `PushService`, `ClientSyncEngine`, `Pull` e `ConflictCoordinator`
  também acima do teto. Separar envelope, quarentena, lotes e rebase.
- [x] 53. `apps/api/src/services/entity-sync-handlers/BaseSyncEntityHandler.ts:1` —
  751 linhas misturando mecânica, OCC, sanitização e tabelas
  hardcoded que furam o registry. Separar e rotear tudo pelo registry.
- [x] 57. `apps/client/src/services/media/MediaFileService.ts:1` — 762
  linhas brutas que só passam pela métrica de linhas de código.
  Separar o arquivo ou contar linhas brutas no gate.
  Feito: separado em `mediaStoragePaths`, `mediaMimeSniffing` e
  `mediaThumbnails`; o service delega e mantém a API pública.
- [x] 58. `apps/client/src/navigation/stacks/StorySelectionStack.tsx:1` —
  668 linhas brutas perto do teto pelo mesmo caminho. Separar por
  subfluxo.
  Feito: cada subfluxo virou seu módulo (`ServerManagementStack`,
  `FriendshipStack`, `PacksStack`, `ShowcaseStack`, `NewsStack`,
  `SettingsStack`, `StorySelectionMainStack`); o arquivo original fica só
  com o drawer, e as telas importam os tipos do stack do seu subfluxo.
- [x] 62. `apps/web/src/styles.css:1` — 1.521 linhas de CSS global do
  admin. Separar por página/componente com tokens compartilhados.
  Feito: 14 arquivos em `apps/web/src/styles/` (tokens primeiro, depois
  base/login/layout/forms/log-detail/messages/activity/payments, os
  polishes que os sobrescrevem, tiers e dialogs) importados na ordem
  original pelo `styles.css` — reconstrução verificada idêntica à
  anterior, cascata inalterada.

### Camadas: rotas, telas, hooks e services

- [x] 21. `apps/api/src/services/payments/CheckoutService.ts:208` —
  sequência expira/insere/chama provedor/atualiza sem transação.
  Transação com compensação ou outbox para a chamada ao provedor.
- [x] 24. `apps/client/src/components/features/gallery/GalleryManager/GalleryMediaViewerOverlay.tsx:3`
  — componente importa valor de tela (idem
  `ShippedPacksInstallerOverlay`). Mover o conteúdo para `components/`.
- [x] 25. `apps/client/src/screens/narrative-elements/choices/ChoiceViewScreen.tsx:27`
  e `apps/client/src/screens/enter-stack/servers/ServerDetailScreen.tsx:43`
  — telas instanciam services e abrem Drizzle direto, furando hooks.
  Extrair hooks co-localizados e estender o teste de camadas além das
  telas de formulário.
- [x] 26. `apps/client/src/hooks/social/useUserProfileResolver.ts:47` —
  hook consulta o banco direto (idem `useAuthorProfiles`). Mover as
  consultas para services chamados pelos hooks.
- [x] 27. `apps/client/src/screens/enter-stack/account/AppSettingsScreen.tsx:254` —
  tela orquestra sequência de persistência sensível à ordem. Mover
  para um método de service.
- [x] 29. `apps/verification/src/pages/upload/uploadRoute.ts:121` — rota
  orquestra gravar blob, marcar enviado e queimar token, e lê o store
  direto em outros pontos. Mover a sequência para o service da
  verification.
- [x] 55. `apps/payments/src/routes.ts:163` — handler de 372 linhas com
  seleção de provedor, mock e verify inline, sem camada de serviço.
  Extrair service espelhando a estrutura da verification.
- [x] 54. `apps/client/src/components/features/list-items/SceneListItem.tsx:14` —
  tipos Drizzle vazam para a apresentação, sem DTO. Mapear linhas
  para DTOs na fronteira service/hook.

### Duplicação entre cópias

- [x] 19. `packages/charon-drizzle-postgres/index.ts:64` e
  `packages/charon-drizzle-core/serverOperationLog.ts:58` — 488 +
  298 linhas idênticas entre os três dialetos. Extrair núcleo
  parametrizado por dialeto.
- [x] 23. `apps/api/src/services/payments/connector/signedClient.ts:49` —
  cliente assinado duplicado na verification, com deriva real.
  Extrair pacote/helper compartilhado de assinatura.
- [x] 30. `apps/payments/src/protocol/signing.ts:116` — cópias de
  assinatura/nonce já divergiram (verification tem `verifyCanonical`,
  payments não). Compartilhar o helper ou prender as duas cópias com
  teste de conformidade.
- [x] 44. `apps/client/src/hooks/social/useAuthorProfiles.ts:39` —
  lookup história→servidor duplicado em `useFavoriters.ts:30`.
  Extrair hook/serviço comum.
- [x] 47. `apps/e2e/tests/support/app.ts:35` — `acceptDocument`
  duplicado em `online.ts:20`. Extrair helper parametrizado.
- [x] 56. `packages/shared/manuscript/reader/readerEngineCore.ts:1` —
  lógica de simulação copiada como string da versão tipada. Gerar ou
  compartilhar a partir da fonte única, mantendo o teste de igualdade.
  Feito: core único sobre o qual a string publicada é gerada
  (`readerEngineSource.ts` via `scripts/generate-reader-engine.ts`, com
  `--check` no CI) e a simulação tipada se adapta.
- [x] 59. `scripts/count-code-lines.ts:94` — `countLines` duplicado no
  teste de camadas do client; prefixos de cobertura duplicados entre
  check e update. Extrair lib compartilhada.
  Feito: `scripts/lib/codeLines.ts` (o `code:lines` e os testes de teto
  do client e do shared contam por ela) e `scripts/lib/coverageScopes.ts`
  (check e update leem os mesmos escopos).

### Testes e ferramenta de arquitetura

- [x] 17. `packages/shared/test/manuscript/reader/storyReader.test.ts:558`
  (e `apps/api/test/modules/newsPosts.integration.test.ts:115`,
  `apps/client/test/screens/enter-stack/social/FriendshipFormScreen.test.tsx:245`) —
  sleeps de relógio real de 50 a 2.100 ms. Trocar por timers falsos,
  esperas por asserção ou retrodatação de timestamps.
- [x] 20. `packages/charon/test/architecture.test.ts:15` — a varredura
  exclui `adapters/` e `registry/`, só olha especificadores `from` e
  não procura vocabulário de host nem `import()` dinâmico. Varrer
  tudo, com vocabulário e imports dinâmicos.
- [x] 33. `apps/client/test/architecture/layering.test.ts:391` —
  isenção velha mascara o `age-verification-local.ts` vivo de 677
  linhas de código como arquivado. Dividir o arquivo ou corrigir a
  premissa da isenção.
- [x] 60. `docs/structure/file_structure.md:11` — regra de pastas
  kebab-case sem teste que a imponha. Adicionar teste de arquitetura
  de nomes de pasta.
  Feito: teste no layering do client varrendo as árvores de fonte (com a
  exceção documentada do `components/` PascalCase); renomeados
  `charonFuzz`→`charon-fuzz` e `ageVerificationLocal`→`age-verification-local`;
  AGENTS.md alinhado à exceção.

### Desempenho e concorrência na API

- [x] 22. `apps/api/src/services/tiers/TierEnforcementService.ts:188` —
  fan-out de COUNT por tipo de entidade, chamado duas vezes por
  criação, sem trava: o teto do plano é furável sob concorrência.
  Uma consulta agrupada, em transação.

### Contratos e fronteiras

- [x] 18. `packages/shared/index.ts:247` — o barrel alcança o PDF
  pesado (`pako`/`fontkit`) via `manuscriptPdf`. Exilar atrás de
  subpath como docx/jszip e estender o teste de fronteiras.
  **Confiança menor: custo medido só pelo grafo de imports.**
- [x] 28. `apps/payments/src/routes.ts:373` — `POST /v1/subscriptions/due`
  devolve `{}` ignorando o corpo, e a capacidade nunca é anunciada.
  Implementar o devido ou remover endpoint e capacidade.
- [x] 31. `apps/site/src/api/landing.ts:122` — DTOs espelhados à mão
  com casts de JSON sem validação. Validar com schemas Zod na
  fronteira.
- [x] 34. `packages/shared/schemas/narrative/CharacterSchemas.ts:28` —
  campos Zod duplicados à mão onde Gallery/Tier usam `.omit`.
  Derivar o schema de criação por omit/objeto compartilhado.
- [x] 35. `packages/shared/manuscript/compile/export/timesWidths.ts:4` —
  arquivo gerado por script fora do repo. Commitar o gerador em
  `scripts/` e adicionar checagem de regeneração.
- [x] 36. `packages/charon/core/conflict.ts:7` — pacote de
  contrato depende do charon via shim no barrel. Mover o shim para o
  charon ou exilar do barrel.
- [x] 48. `apps/payments/src/providers/mock.ts:1` — provedor importa
  `STORE_CSS` e monta HTML de apresentação. Injetar CSS/página pela
  camada de rotas.
- [x] 52. `packages/charon-drizzle-sqlite/index.ts:556` — só o sqlite
  entrega ClientDatabase e ConflictStore; postgres/mysql deixam o
  host implementar à mão. Portar para os outros dialetos ou
  documentar a assimetria. **Decisão pendente: confirmar intenção.**

### Engine genérica (charon) e vocabulário

- [x] 37. `packages/charon/client/ClientSyncEngine.ts:462` e
  `packages/charon/core/compaction.ts:20` — vocabulário de host
  (story, character, favourites) em código, comentários e README do
  engine genérico. Renomear para termos genéricos de escopo.
- [x] 38. `packages/charon/ports/RuntimePorts.ts:9` — Clock, Event e
  Media ports exportados sem consumidor no engine. Remover ou marcar
  experimental até o engine consumi-los.
- [x] 39. `packages/charon-drizzle-core/internal.ts:22` —
  `parsePayload` com catch retorna null e vira `{}`: corrupção vira
  payload vazio silencioso. Logar ou lançar.
- [x] 40. `packages/charon/client/Scheduler.ts:72` — timers padrão
  furam o `TimerPort` via `setTimeout` global, apesar de o módulo
  afirmar o contrário. Exigir injeção ou avisar ao usar o padrão.
- [x] 41. `packages/charon/examples/todo/example.ts:244` — `console.log`
  no exemplo que os hosts copiam. Usar o port de logger ou marcar
  como exceção de demonstração.
- [x] 61. `packages/shared/utils/storySimulation.ts:1` e
  `packages/charon/client/Push.ts:6` — imports `../` contra a regra
  do AGENTS.md, sem aliases configurados e com a doc se contradizendo.
  Adicionar aliases e migrar, ou emendar a regra para shared/charon.
  Feito (emenda): são ~1000 imports relativos nos dois pacotes-biblioteca
  e um alias interno teria de resolver em cada consumidor; a regra do
  AGENTS.md e a seção Imports do `file_structure.md` agora delimitam a
  exigência de alias às aplicações.

### Scripts e operação

- [x] 32. `scripts/test-report.ts:22` — o gate preferido omite o
  workspace de verification. Adicionar à lista de projetos.
- [x] 42. `apps/api/src/services/compliance/AccessRecordService.ts:55` —
  `console.error` fora do logger (idem fallback do `ApiLogService`).
  Rotear pelo logger/ApiLogService.
- [x] 43. `apps/api/src/services/sync/publicFavoriteRepair.ts:92` —
  inserts linha a linha dentro de transação com até 8 retries.
  Um insert em lote.
- [x] 45. `apps/client/src/hooks/social/useUserProfileResolver.ts:85` —
  catch retorna undefined em silêncio e a tela mostra o userId cru.
  Logar antes do fallback.
- [x] 46. `apps/web/src/pages/tiers/TiersPage.tsx:89` — `.catch(() => {})`
  mantém a moeda BRL padrão e rotula todos os preços errado. Mostrar
  estado de erro.
- [x] 49. `scripts/lib/version.ts:10` — lista versionada omite a
  verification (1.10 contra 1.11 da raiz). Adicionar o pacote ou
  corrigir a declaração e o gate.
- [x] 50. `scripts/run-all.ts:47` — `--only` com script ausente loga
  skip e sai 0. Sair não-zero quando o pacote nomeado não tem o script.

## Plano de commits

Um commit por item, na ordem dos ranks, com a tag da área tocada:

1. Ranks 1–3 (API): `(API)` cada um, com a caixa marcada neste arquivo
   junto.
2. Ranks 4–8: `(APP)`, `(APP)`, `(APP)`, `(REPO)`, `(REPO)`.
3. Ranks 9–12: `(API)` o 9 (após confirmar a intenção), `(API)` o 10,
   `(API)` o 11, `(APP)` o 12.
4. Daí em diante, um commit por rank, agrupando só quando o próprio
   item já é um grupo mesclado (17, 19, 20, 25, 37, 61).

## Log de conclusão

| Rank | Commit | Data |
|---|---|---|
| 1 | `54cf564d` | 2026-12-17 |
| 2 | `3e24d41e` | 2026-12-17 |
| 3 | `717600e8` | 2026-12-17 |
| 4 | `d8359665` | 2026-12-17 |
| 5 | `e298eaee` | 2026-12-17 |
| 6 | `c456be1b` | 2026-12-17 |
| 7 | `659ccb97` | 2026-12-17 |
| 8 | `dd8e44bb` | 2026-12-17 |
| 9 | `3e7d9414` | 2026-12-17 |
| 10 | `838bab78` | 2026-12-17 |
| 11 | `7ea6a944` | 2026-12-17 |
| 12 | `b2c17489` | 2026-12-17 |
| 13 | `e27461c5` | 2026-12-17 |
| 14 | `59063f65` | 2026-12-17 |
| 15 | `6e684079` | 2026-12-17 |
| 16 | `228b492f` | 2026-12-17 |
| 17 | `f92d7763` | 2026-12-17 |
| 18 | `68a821ec` | 2026-12-17 |
| 19 | `2c88efd8` | 2026-12-17 |
| 20 | `e550e9d1` | 2026-12-17 |
| 21 | `69d7dab4` | 2026-12-17 |
| 22 | `435a432e` | 2026-12-17 |
| 23 | `9ceae102` | 2026-12-17 |
| 24 | `ff9a1298` | 2026-12-17 |
| 25 | `cf1587ab` | 2026-12-17 |
| 26 | `b9ceac8a` | 2026-12-17 |
| 27 | `dfb68c3d` | 2026-12-17 |
| 28 | `e4338ec6` | 2026-12-17 |
| 29 | `d4de9d5b` | 2026-12-17 |
| 30 | `129a1126` | 2026-12-17 |
| 31 | `64b0ebbd` | 2026-12-17 |
| 32 | `309aa7ab` | 2026-12-17 |
| — | `e9bf0fb5` | 2026-12-17 |
| 33 | `2ec8ce76` | 2026-12-17 |
| 34 | `198190be` | 2026-12-17 |
| 35 | `d74d3855` | 2026-12-17 |
| 36 | `ea98ebbd` | 2026-12-17 |
| 37 | `dc634e48` | 2026-12-17 |
| 38 | `1a0e1776` | 2026-12-17 |
| 39 | `765bfdb2` | 2026-12-17 |
| 40 | `34f11b7d` | 2026-12-17 |
| 41 | `9b9a6a8f` | 2026-12-17 |
| 42 | `33c121ec` | 2026-12-17 |
| 43 | `1b06fb26` | 2026-12-17 |
| 44 | `07e06a2d` | 2026-12-17 |
| 45 | `8c3900bd` | 2026-12-17 |
| 46 | `283edea0` | 2026-12-17 |
| — | `b9016c7b` | 2026-12-17 |
| 47 | `797f7117` | 2026-12-17 |
| 48 | `09220ba9` | 2026-12-17 |
| 49 | `477f11b9` | 2026-12-17 |
| 50 | `9f276d50` | 2026-12-17 |
| 51 | `eb7c49b1` | 2026-12-17 |
| 52 | `30cd956c` | 2026-12-17 |
| 53 | `9273f7d2` | 2026-12-17 |
| 54 | `c0661380` | 2026-12-17 |
| 55 | `6ddea335` | 2026-12-17 |
| 56 | `4f295a41` | 2026-12-17 |
| 57 | `131d7a20` | 2026-12-17 |
| 58 | `674bed65` | 2026-12-17 |
| 59 | `1e85b6f5` | 2026-12-17 |
| 60 | `bd600e83` | 2026-12-17 |
| 61 | `c60cc020` | 2026-12-17 |
| 62 | `_(este commit)_` | 2026-12-17 |
| — | `14cd9252` | 2026-12-17 |
| — | `19c70d20` | 2026-12-17 |
| — | `5519f39e` | 2026-12-17 |

