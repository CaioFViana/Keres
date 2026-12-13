# Plano: News e Timeline (posts do servidor)

Status: **fase 1 implementada** (texto + imagens, os dois lados; o achado de refresh do §17
também corrigido). Vídeo (§12) e composer web (§15) seguem como fases seguintes.
Registrado em 2026-12-12, a partir da investigação de como a API serve a landing page e o showcase hoje.

## 1. A ideia

Uma feature de servidor, em duas coleções separadas que compartilham o mesmo modelo:

- **News** — posts oficiais do servidor, escritos por um admin a partir do painel
  (`apps/web`, em `/admin`). Aparecem com o selo **Admin** e o nome de quem postou.
  São a página `/news` da landing do servidor e a aba News do showcase.
- **Timeline** — posts de usuários comuns, escritos a partir do app Keres
  (`apps/client`). Um autor usa os posts para falar com seus fãs — teasers,
  avisos, bastidores. Aparecem na timeline pública do perfil do autor
  (showcase web e dentro do app) e podem aparecer num feed global.

As duas são **abas separadas**: post oficial nunca entra na timeline de um
usuário, e post de usuário nunca entra na News. Uma conta admin também pode
atuar como usuário comum: pelo app, os posts dela são posts de usuário comuns,
sujeitos ao tier dela, e vão para a timeline dela; pelo painel, são oficiais.

Regras centrais, decididas:

- O usuário **não posta pelo website**. Ele posta pelo app. O website
  (landing + showcase) é somente leitura.
- Um post pode **marcar uma história do próprio autor** (ex.: “teaser da
  história X”). Somente histórias do próprio autor — nada de colaborador nem
  de história alheia nesta versão.
- O sistema **não passa pela sync engine** e **não conta nos limites da
  história marcada**. O post é 100% independente, editável depois, com selo
  de editado.
- **Rascunho existe desde a fase 1**, dos dois lados (admin no painel,
  usuário no app).
- **Vídeo fica para a fase 2.** A fase 1 é texto + imagens, voltada a
  notícias e comunidade.
- Flag de conteúdo adulto é **manual quando nenhuma história é marcada** e
  **herdada da história quando há marcação**.
- News e timeline devem ser **visíveis e utilizáveis dentro do app**, em
  entrada própria no drawer (ver §9), não como aba a mais no browse do
  showcase, que já está cheio.
- Na landing, News é uma **página própria `/news`** em estrutura de blog
  (lista + detalhe do post), não uma seção da home — a home já é longa e
  uma lista de posts a poluiria (ver §10).
- Existem os **dois feeds**: o global (todos os autores) e o por perfil
  (timeline de um autor). Um não substitui o outro.
- **Comentários ficam fora desta fase.** Em vez disso, posts têm
  **reações por enum fixo**: cada valor do enum é um emote diferente,
  renderizado hoje com símbolos/emotes padrão. Os valores são da plataforma
  e poderão ser customizáveis no futuro sem migrar dados — o banco guarda
  só o valor do enum (ver §6.5).

## 2. Como a landing do servidor é gerada hoje (contexto)

Não há geração por request nem SSR. É build estático prévio servido pela API:

- `apps/site` tem dois builds do mesmo código:
  - GitHub Pages: `vite.config.ts`, base `/Keres/`, saída `dist/`, com
    `.nojekyll` e cópia de `index.html` para `404.html`;
  - Servidor: `vite.landing.config.ts`, base `/_landing/`, saída
    `dist-landing/`, e `define` de `VITE_SITE_VARIANT=landing`.
- O `prebuild` da API roda os builds web, do client hospedado e
  `site:build:landing`; o empacotador copia os quatro bundles de
  `WEB_BUNDLES` exigindo `index.html` em cada um.
- No boot, `loadWebSurfaces` resolve cada bundle uma vez; bundle ausente só
  derruba a própria superfície.
- Rotas: `GET /` serve o index da landing se `isLandingEnabled` (senão
  redireciona para client hospedado, showcase ou Swagger); `/_landing/*`
  serve os arquivos; `/terms` e `/privacy` servem o mesmo index. Os arquivos
  usam prefixo porque montar em `/` sombrearia o `/api`.
- O frontend da landing não tem roteador: lê `window.location.pathname`
  apenas para escolher entre home e documento legal. Qualquer outro path cai
  no catch-all que redireciona para `/` — uma página `/news` precisaria de
  registro explícito, seguindo o precedente de `/terms`.
- A variante é resolvida em tempo de build (`isLandingBuild`): tiers,
  contato, seção oficial e páginas legais só existem no build do servidor.
  É esse mecanismo que garante “News não vai para o GitHub Pages”.
- Os dados vêm em runtime, com URLs relativas ao servidor que serve a
  página: tiers, contato, config do showcase. Falha na sondagem é tratada
  como desligado.

## 3. Como o showcase é servido hoje (contexto)

- Segundo build de `apps/web` (`--mode showcase`): entrada `showcase.html`
  renomeada para `index.html`, base `/_showcase/`, saída `dist-showcase`.
- Páginas em `/showcase` com fallback SPA; `BrowserRouter` com basename
  `/showcase` em produção. Rotas atuais: home de histórias, história e
  leitor, autores, autor, packs, sobre.
- A API pública (`/api/public/*`) responde 404 com o showcase desligado,
  exceto `/config`. As chamadas próprias da landing (tiers, contato) vivem
  em módulo irmão, fora desse guard, para funcionarem sem showcase.
- Os switches vivem na tabela singleton `showcase_settings`, todos
  desligados por padrão: showcase, client hospedado e landing têm controles
  independentes.
- Página de autor hoje só existe para contas com história publicada visível
  àquele visitante; sem isso responde como se o usuário não existisse. Bio,
  links e tema são texto puro, nunca interpretados como markup.
- Paginação já padronizada: `limit`/`offset` com total em `X-Total-Count`
  nas listagens públicas; ETag/304 na listagem de histórias.

Isso sustenta a feature sem bundle novo:

| Peça | Estado atual | Reuso |
| --- | --- | --- |
| Landing do servidor | Build separado com variante | Página `/news` só com `isLandingBuild` |
| Showcase web | Router + fallback SPA | Aba News + timeline no autor |
| Leitura pública | `/api/public/*` com guard | Feed paginado de posts |
| Bytes de mídia | `media_blobs` + storage local/S3 | Anexos dos posts |
| Limites por plano | `TierEnforcementService` | Cotas de posts do usuário |
| Escrita admin | Painel em `/admin` com `requireAdmin` | CRUD de posts oficiais |
| Perfil público | Autor no showcase, editado no app | Timeline por autor |

## 4. O que não reutilizar

- **A rota atual de blobs** (`/media/:storyId/blobs/:hash`) é presa a uma
  história e exige permissão de escritor nela. Posts precisam de rota
  própria, análoga, sem história.
- **A sync engine e o cadastro de entidades.** Post não é dado de história:
  não tem `storyId` obrigatório, não vai ao operation log, não tem tabela
  local no client, não entra em export de história. Todo o checklist de
  “adicionar uma entidade” não se aplica.
- **O composer no showcase web.** O login lá existe só para destravar a
  prateleira adulta; a superfície foi desenhada como somente leitura.

## 5. Modelo de dados proposto

Uma tabela de posts por servidor (migrations nos dois dialetos, Postgres e
SQLite, como todas as outras):

| Campo | Tipo / regra |
| --- | --- |
| `id` | texto, ULID como no resto do schema |
| `authorUserId` | FK para `users`; quem escreveu, admin ou não |
| `kind` | `official` ou `user`, fixado pela rota de escrita (ver §7) |
| `title` | texto limitado |
| `body` | texto puro, parágrafos por quebra de linha |
| `referencedStoryId` | FK anulável para `stories`; somente história do autor |
| `isNsfw` | flag manual; só vale quando não há história marcada (ver §6) |
| `status` | `draft` ou `published` |
| `publishedAt` | nulo até a primeira publicação; imutável depois |
| `createdAt` / `updatedAt` | `updatedAt` conduz o selo de editado |
| `isDeleted` / `deletedAt` | soft-delete, padrão do schema |

Anexos em tabela própria, ligando post ao blob por hash:

| Campo | Regra |
| --- | --- |
| `postId` | FK para o post |
| `hash` | FK para `media_blobs` (bytes deduplicados por conteúdo) |
| `mimeType` / `sizeBytes` | copiados do blob no upload |
| `sortOrder` | ordem de exibição |
| `caption` | legenda opcional |

Índices de leitura: `(kind, status, publishedAt desc)` para os feeds e
`(authorUserId, status, publishedAt desc)` para a timeline por autor.

## 6. Regras de negócio

### 6.1 Ciclo de vida

- Criar salva como **rascunho** por padrão; publicar é ação explícita
  (`publishedAt` nasce na primeira publicação).
- Publicado, o post só pode ser **editado** (título, corpo, referência,
  anexos, flag manual) ou **excluído**. **Despublicar não existe** — decisão
  registrada: publicado nunca volta a rascunho. Quem quer tirar um post do
  ar exclui (soft-delete; admin também pode, §14).
- Editar nunca muda `publishedAt`: post editado **não volta ao topo** da
  timeline nem do feed.
- **Selo de editado:** exibido quando o post está publicado e
  `updatedAt > publishedAt` (com tolerância pequena de relógio).
- Edições **não consomem** a cota diária, que conta somente publicações
  (ver §10).
- Rascunho é visível apenas ao autor — e, para oficiais, a qualquer admin.
  Rascunhos de posts de usuário não são listados ao admin como conteúdo
  editável; o admin pode ocultar/apagar post publicado, nunca editar o
  texto alheio (ver §14).

### 6.2 Referência à história

- Opcional. Quando presente, o servidor exige: história existe, não está
  apagada e `stories.userId === authorUserId`. Nada além disso é exigido —
  em particular, a história **não precisa estar publicada** no showcase;
  teaser de história ainda não lançada é o caso principal.
- A referência é somente um vínculo de exibição. Não publica, não aparece
  como publicação, não conta entidade nem storage da história.
- Na leitura, resolve ao vivo: título atual com link para a história no
  showcase quando ela está publicada e visível àquele visitante; só o
  título, sem link, quando existe mas não está publicada ou não é visível;
  referência omitida por completo quando a história foi apagada. O post
  permanece intacto nesses casos.
- No client, o seletor lista as histórias locais do próprio autor naquele
  servidor. Uma história ainda não sincronizada será recusada pelo servidor
  com mensagem clara — o servidor é a autoridade.

### 6.3 Conteúdo adulto

- Sem história marcada: vale a flag manual do autor.
- Com história marcada: vale o `stories.isNsfw` **ao vivo**, como o
  catálogo do showcase já faz com histórias. A flag manual continua gravada
  e volta a valer se a referência for removida.
- No composer, marcar uma história trava o toggle mostrando o valor
  herdado; desmarcar destrava com o valor manual anterior.
- A leitura de post adulto usa o mesmo gate de espectador das histórias
  (sessão verificada + opt-in `showNsfw`), nunca um mecanismo novo.

### 6.4 Visibilidade

- Post de usuário publicado: visível somente com o showcase ligado, autor
  ativo e conta não apagada — a mesma família de regras do catálogo.
- Post oficial publicado: visível na landing quando a landing está ligada;
  no showcase web e no app quando o showcase está ligado.
- A página pública do autor passa a existir quando a conta tem história
  visível **ou** post de usuário publicado visível. Conta só com rascunhos
  continua inexistente publicamente.
- Listagens públicas: `limit`/`offset`, ordem `publishedAt DESC`, total em
  `X-Total-Count`, seguindo o padrão atual dos autores.
- Existem **os dois feeds simultaneamente**: o global (todos os autores) e
  o por perfil (filtrado por autor). São a mesma consulta com ou sem filtro
  de autor, expostos em superfícies próprias (§8, §9).

### 6.5 Reações

Comentários estão fora desta fase. Em vez deles, todo post publicado pode
receber reações por **enum fixo de emotes**: cada valor do enum é um emote
diferente, e o desenho guarda apenas o valor — nunca o símbolo renderizado.

Conjunto inicial proposto (símbolos padrão, sem custo de assets):

| Valor do enum | Símbolo inicial |
| --- | --- |
| `like` | 👍 |
| `love` | ❤️ |
| `fire` | 🔥 |
| `applause` | 👏 |
| `wow` | 🤯 |
| `joy` | 😂 |

Regras registradas:

- Uma tabela `post_reactions` com `postId`, `userId` e `reaction` (o valor
  do enum, como texto), única por `(postId, userId)`.
- **Uma reação por usuário por post.** Reagir de novo com outro valor troca
  a anterior; reagir com o mesmo valor remove a reação (toggle). Sem
  histórico nesta versão.
- O enum vive no pacote compartilhado, junto do mapeamento valor → símbolo
  padrão. As telas resolvem o símbolo por esse mapa, nunca gravam emoji
  direto. Quando os emotes da plataforma forem customizáveis, só o mapa (ou
  uma configuração do servidor) muda: nenhum dado existente precisa migrar,
  porque o banco guarda o valor.
- Leituras públicas devolvem, por post, a contagem por valor do enum já
  agregada no servidor e — para visitante com sessão — qual é a reação dele.
  Contagem em lista é agregada em lote, um `GROUP BY` por página, nunca um
  N+1 por card.
- Reagir exige conta: no app, a sessão do servidor; no showcase web, o
  login que já existe para a prateleira adulta. Visitante anônimo lê as
  contagens, mas não reage.
- **Não há limites de tier para reações, de nenhum tipo.** Registrado por
  decisão: nem posts por dia, nem quantidade por post, nem total — reagir,
  trocar ou remover é ilimitado para qualquer conta, inclusive a gratuita,
  e nenhum campo de tier controla isso. Reações não são postagem: não
  consomem cota de tier (a família de §11 é só de posts de usuário) nem
  entram no log de publicações.
- Valem as mesmas visibilidades do post: só post publicado e visível àquele
  espectador pode ser reagido ou contado para ele. Ocultar/apagar um post
  esconde suas reações junto.
- Premissa registrada (confirmar na implementação): reações valem para
  posts dos dois `kind`, oficiais e de usuário, inclusive o próprio autor
  reagindo ao próprio post.

## 7. Escrita

### 7.1 Admin, pelo painel

- Nova página no painel (`apps/web` admin) com lista paginada, criar,
  editar, publicar, excluir e anexar imagens — o mesmo molde das páginas de
  mensagens/tiers/stories.
- Rota `/api/admin/news-posts` com `requireAdmin` (conferido no banco por
  request, nunca pelo JWT). Toda escrita fixa `kind=official`.
- Entradas novas nas regras de auditoria de requests, como as demais ações
  administrativas.
- Post oficial não passa por cota de tier (ver §10), mas continua sujeito
  ao teto global de arquivo do servidor.

### 7.2 Usuário, pelo app (`apps/client`)

- Telas novas na stack de gerenciamento de servidor, ao lado da tela de
  perfil público: **“Meus posts”** (rascunhos e publicados, com badges de
  status e de editado) e o **composer** (criar/editar, salvar rascunho ou
  publicar, anexar imagens, marcar história própria, toggle de adulto
  travado/destravado conforme §6.3).
- Serviço de API novo no padrão por servidor já usado no client
  (`clientFor(server)` com o token da conta naquele servidor), com rotas
  autenticadas próprias, ex.: `/api/user/news-posts` e
  `/api/user/news-posts/:id/publish`. Toda escrita fixa `kind=user` —
  inclusive quando a conta é admin, porque a rota é a do usuário.
- **Online-only**, como o perfil público: sem conexão, mostra o erro padrão
  em vez de enfileirar localmente. Nada de tabela local nem de sync.
- Quando o showcase do servidor está desligado, o composer bloqueia a
  publicação com o aviso já usado pelo perfil público, porque o servidor
  recusa publicação nesse estado.
- Plano e cotas restantes exibidos no composer a partir do plano da conta
  que o client já busca por servidor.

### 7.3 Upload de mídia

- Segue o fluxo da galeria: escolhe o arquivo no aparelho (seletor e MD5 já
  existem no client para a mídia da galeria), pergunta ao servidor quais
  hashes faltam, sobe só os faltantes para a rota nova de mídia de posts,
  e o post referencia os hashes. Bytes primeiro quando ainda não há post:
  rascunho é criado antes do upload, então nunca há blob órfão sem post.
- A validação da fase 1 aceita **somente imagens** (PNG/JPEG/WebP e
  congêneres raster da lista já suportada), com teto por arquivo menor ou
  igual ao teto global `MEDIA_MAX_BYTES`. SVG fica fora: o precedente do
  logo do showcase exclui SVG justamente para não carregar script.
- Tipos de vídeo são recusados com erro claro na fase 1 (ver §12).

## 8. Leitura no showcase web

- Nova rota `/news` (lista de oficiais) e navegação ganha o item News.
  Posts oficiais exibem selo **Admin**, nome e avatar do admin autor,
  data e selo de editado quando aplicável.
- A página do autor ganha a seção **timeline** com os posts de usuário
  publicados daquele autor, paginada, mais novos primeiro. Oficiais do
  mesmo admin não entram aqui.
- **Feed global de usuários**: rota própria `/timeline` no showcase web,
  com item próprio na navegação, listando posts de usuário publicados de
  todos os autores, mais novos primeiro. É a mesma consulta da timeline por
  perfil sem o filtro de autor (§6.4) — os dois feeds coexistem.
- Cards de post mostram as contagens de reação (§6.5); visitante com sessão
  reage direto do card e do detalhe, anônimo não.

## 9. Leitura dentro do app

Decisão: **entrada própria no drawer**, fora do browse do showcase. As abas
atuais do browse (`stories | authors | packs`) já estão cheias, e News não é
uma lista de histórias.

- Nova entrada de drawer **“News”** com stack própria, no molde da stack do
  showcase: a raiz lista os servidores (servidor padrão primeiro, depois os
  registrados; visitante por link colado continua possível reusando o campo
  de link existente), e cada servidor abre a tela de News daquele servidor.
- A tela de News tem duas abas internas, espelhando a separação das coleções:
  - **Notícias** — posts oficiais publicados, com selo Admin e autor;
  - **Timeline** — feed global de posts de usuário publicados de todos os
    autores daquele servidor, mais novos primeiro.
- Ambas paginam por `offset`/`limit` com o hook paginado que o browse já
  usa. Leitura segue a mesma regra do showcase no app: servidor registrado
  envia a sessão (a prateleira adulta aparece a quem tem direito), visitante
  lê como qualquer visitante do site.
- A **timeline por autor** aparece também na tela do autor dentro do app,
  como seção abaixo das histórias, buscando do endpoint próprio de posts do
  autor — sem engordar o payload compartilhado da página do autor, que o
  client e o web consomem hoje.
- “Meus posts” (rascunhos, editar, publicar, excluir) mora na stack de
  gerenciamento de servidor, junto do perfil público — é a superfície de
  escrita do usuário (§7.2), separada da leitura pública acima.

## 10. Landing: página própria `/news`

Decisão: News é uma **página própria em estrutura de blog**, não uma seção
da home. A home já é uma página longa de seções empilhadas; uma lista de
posts ali poluiria a leitura e não teria lugar de crescer.

- Somente no build do servidor (`isLandingBuild`), listando oficiais
  publicados do servidor que serve a página.
- Estrutura de blog: **lista** em `/news` (título, imagem de capa quando
  houver, trecho, data, selo se editado, contagens de reação) e **detalhe**
  em `/news/:id` (post completo com anexos em ordem, referência à história
  quando marcada, autor admin com selo, reações).
- A landing não tem roteador: a página segue o precedente legal — o `App`
  lê o pathname e troca lista/detalhe — e a API registra as rotas
  explicitamente (`GET /news` e `GET /news/*` servindo o mesmo index, como
  `/terms` e `/privacy`), porque o catch-all atual redirecionaria o reload
  para `/`. Sem registro, favorito e F5 quebram.
- A navegação da landing ganha o item **News** apontando para `/news` (não
  âncora de seção). A home pode ganhar no máximo um teaser curto com link,
  sem lista de posts.
- Detalhe por `id` na v1. Slug por título fica para depois, se SEO pedir —
  o `id` não muda, então migrar a URL depois não quebra o modelo.
- No GitHub Pages a variante `pages` não renderiza item de menu, rota nem
  chamada de API: nada de link morto.

## 11. Tiers e cotas (somente posts de usuário)

Nova família de tetos no tier do usuário, na convenção atual — coluna
anulável, `null` = ilimitado, `0` = proibido — sem tocar nenhum limite da
história marcada:

| Cota | Onde é conferida |
| --- | --- |
| Posts publicados por dia (`maxNewsPostsPerDay`, janela móvel de 24h) | No ato de publicar; registro em log próprio no molde de `publication_log`/`message_log` |
| Bytes de mídia por post (`maxNewsMediaBytesPerPost`) | Na criação/edição do rascunho |
| Imagens por post (`maxNewsImagesPerPost`) | Na criação/edição do rascunho |
| Armazenamento total de mídia de posts (`maxNewsStorageBytesTotal`) | Na criação/edição do rascunho, incluindo rascunhos |

Detalhes:

- A contagem de bytes usa o **tamanho real do blob** gravado, como já é
  feito para galerias, para não deixar declarar zero e subir o teto inteiro.
- A janela de 24h é móvel (não “por dia corrido”), igual à de publicações:
  não precisa de fuso nem libera cota à meia-noite. Excluir um post não
  devolve a cota do dia; editar também não consome.
- Post oficial **não** passa por cota nenhuma — o autor é o operador do
  servidor. Continua valendo o teto global por arquivo.
- Cada campo novo de tier atravessa os lugares de sempre: schema
  compartilhado (`TierCreateInput`, `AccountPlan`, tier público), tabela
  nos dois dialetos, rota admin de tiers, formulário de tiers no painel
  (com o campo de armazenamento reaproveitando o input de unidades já
  existente) e, se forem exibidos na landing, o payload público de tiers.
- A corrida conhecida de contagem-por-leitura (dois pedidos simultâneos no
  limite passam juntos) é a mesma aceita hoje para publicações e mensagens:
  teto de plano, não limite financeiro.

## 12. Vídeo: adiado para a fase 2

A fase 1 é notícias e comunidade em texto + imagem. Vídeo fica fora porque,
hoje, mídia é servida como arquivo inteiro pela API:

- não há suporte a `Range` na entrega de blobs, então `<video>` não faz
  seek direito nem começa rápido;
- não há transcodificação nem thumbnail no servidor — capas e imagens são
  servidas como originais;
- no backend local, os bytes passam pelo processo da API; no S3 já existe
  `presignGet` no storage (hoje usado com TTL curto para downloads de
  publicação).

O que a fase 2 precisa desenhar:

- entrega com range na rota de mídia do post, ou URL assinada longa para
  vídeo público (e curta, com gate, para adulto);
- poster: o client já gera thumbnail local de vídeos da galeria, então o
  poster pode ser enviado do aparelho junto do arquivo;
- cota de vídeos por post e bytes de vídeo por post no tier, no mesmo molde
  de §11;
- teto separado de tamanho para vídeo, em vez do teto único de mídia.

Até lá, a validação de post recusa tipos de vídeo com erro claro, mesmo que
a galeria de histórias os aceite.

## 13. Ciclo de vida dos blobs (cuidado obrigatório)

A varredura que apaga blobs sem referência olha somente referências em
galerias. Anexos de posts precisam entrar nessa checagem — referência viva
nas duas tabelas — ou a mídia de um post vivo seria apagada após o período
de graça atual de sete dias. O mesmo vale para contagem de “referenciado”
ao apagar/excluir: post excluído libera o blob para a varredura; conta de
usuário apagada esconde seus posts da leitura pública pelas regras de
visibilidade (§6.4), sem apagar bytes por baixo de outros autores que
reusem o mesmo hash.

## 14. Moderação, auditoria e conformidade

- Toda escrita administrativa entra nas regras de auditoria de requests
  (`admin.news_post_*`), como as demais ações do painel.
- Admin pode **ocultar** (status interno de moderação ou soft-delete) e
  apagar post de usuário pelo painel. Nunca editar o texto alheio.
- Posts de usuário são conteúdo público gerado por usuário. Os alvos de
  evidence hold atuais são história, usuário, mensagem e publicação — não
  incluem posts. Se a conformidade exigir o mesmo cuidado, a fase de
  moderação adiciona o alvo `news_post` com captura no serviço de
  compliance. Fica como decisão explícita, não como suposição.
- Corpo é sempre texto puro nesta versão: não há renderizador markdown nem
  sanitizador nas superfícies web, e o precedente da bio pública é nunca
  interpretar markup do autor. Markdown, se um dia entrar, pede uma
  dependência de sanitização própria.

## 15. Fases

### Fase 1 — texto e imagens, os dois lados

- API: tabelas (posts, anexos, log de publicação de posts, reações) nos
  dois dialetos; rotas públicas paginadas (oficiais, timeline global,
  timeline por autor, mídia) já com contagens de reação agregadas; rotas
  admin de CRUD/publicação; rotas do usuário (meus posts,
  criar/editar/publicar/excluir, status e upload de mídia, reagir/trocar/
  remover reação); enforcement de tier de §11; extensão da varredura de
  blobs (§13).
- Painel admin: página de posts com rascunho/publicar/editar/excluir e
  upload de imagens; campos novos de tier no formulário de tiers.
- Landing: página própria `/news` (lista + detalhe) somente no build do
  servidor, com rotas registradas na API (§10).
- Showcase web: aba News de oficiais; rota `/timeline` com o feed global de
  usuários; seção de timeline na página do autor; reações nos cards e no
  detalhe para quem tem sessão.
- App: entrada News no drawer com abas Notícias/Timeline; timeline na tela
  do autor; reações na leitura; “Meus posts” e composer na stack de
  gerenciamento de servidor, com seletor de imagens, seletor de história
  própria e toggle de adulto herdado/manual.
- Schemas compartilhados novos para post, anexos, enum de reações com o
  mapa de símbolos padrão e as cotas de tier.

### Fase 2 — vídeo

Range ou URL assinada para vídeo, poster do aparelho, cotas de vídeo no
tier e teto próprio de tamanho. Nada do modelo da fase 1 precisa mudar:
`mimeType` e `sizeBytes` já estão no anexo desde o início.

### Fase 2 opcional — composer no showcase web

Registrado como razoável e adiado: um composer de posts do usuário dentro
do showcase web, somente quando a origem é um servidor registrado e há
sessão ativa (visitante por link nunca posta). Reaproveitaria as mesmas
rotas autenticadas do usuário da fase 1 — nada de endpoint novo de escrita,
só a última superfície.

- O caso concreto é o autor logado lendo a própria história no showcase e
  postando o teaser sem abrir o app (botão contextual na página da própria
  história).
- **Pré-requisito:** corrigir o refresh da sessão do showcase (§17). Sem
  isso, um composer perde a sessão no meio (access token de 1h).
- A fase 1 continua com superfície única de escrita: o app. Quem está no
  browser já posta pelo client hospedado, que é o app no browser.

### Opcional — moderação reforçada

Alvo de evidence hold para posts, fluxo de denúncia de post e fila de
moderação no painel, se a conformidade pedir (§14).

## 16. Questões em aberto

Resolvidas nesta revisão: landing tem página `/news` própria (§10); feed
global e por perfil coexistem (§6.4, §8, §9); comentários fora da fase 1,
com reações por enum fixo no lugar (§6.5).

Premissas aplicadas como estavam registradas na implementação (revisar se outra for a intenção):

- Reações valem para posts dos dois `kind` e para o próprio autor (§6.5).
- Uma reação por usuário por post, com troca e remoção por repetição (§6.5).
- Conjunto inicial de seis emotes com símbolos padrão (§6.5); a lista final
  é decisão de produto, e trocar símbolos depois não toca dados nenhum.

Em aberto, sem bloquear a fase 1:

- Slug por título nas URLs do blog (§10): só se SEO pedir.
- Comentários: feature nova sobre esta base, se um dia entrar, com cota
  própria no tier e moderação (§14).

## 17. Achado relacionado: sessão do showcase sem refresh (bug)

Investigado ao avaliar o composer web: **a sessão do showcase expira em 1h
sem renovação, e isso é um bug**, não uma limitação do servidor.

- O login do servidor sempre devolve `{ accessToken, refreshToken }` no
  corpo da resposta (access de 1h, refresh de 7 dias). O modo
  `session: 'token'` só suprime os cookies, de propósito: existe um único
  par de cookies por origem e ele pertence ao client hospedado; o painel e
  o showcase não podem trocá-lo.
- O `/auth/refresh` aceita o refresh token no corpo da requisição, não só
  no cookie, e devolve um par novo rotacionado.
- O client do showcase, porém, desestrutura **só** o `accessToken` da
  resposta de login e o guarda em `sessionStorage`; o `refreshToken` é
  descartado. Quando o access expira, `fetchViewer` devolve `null` e o
  provedor trata o leitor como anônimo: a prateleira adulta some no meio da
  leitura, sem aviso, e uma reação ou composer web falhariam do mesmo modo.
- O app já faz o caminho certo: guarda o par de tokens por servidor e
  renova chamando `/auth/refresh` quando o access vence.

Correção (pequena, só no showcase): guardar o `refreshToken` junto do
access em `sessionStorage`, e quando uma chamada autenticada falhar por
token vencido, renovar via `POST /auth/refresh` com o token no corpo,
guardar o par novo e repetir uma vez; falha na renovação limpa os dois e
volta ao anônimo. Trade-off já aceito hoje: o refresh fica no mesmo lugar
onde o access já fica (a alternativa inalcançável ao JavaScript seria o
cookie httpOnly, que colidiria com o do client hospedado).

Este achado é independente da feature de posts — vale corrigir por si só —
mas é **pré-requisito** para reações web confiáveis além de 1h de sessão e
para qualquer composer web (§15).

Resolvido na implementação da fase 1: o showcase agora guarda o par
(access + refresh) em `sessionStorage`, renova uma vez via
`POST /auth/refresh` quando o access vence (no `fetchViewer` e na montagem
do provedor) e esquece os dois quando a renovação é recusada. Cobertura em
`apps/web/test/showcase/showcaseAuth.test.tsx`.

## 18. Verificação (`verify`) e a rodada de correções

A primeira passagem deixou as superfícies novas sem testes no web e no
site (abaixo dos pisos de cobertura), seis suites do client vermelhas por
convenções não observadas e um export morto no e2e (`knip`). Correções,
sem rebaixar nenhum piso:

- **Web**: testes da página do painel (lista, filtros, criar/editar com
  imagens, publicar, moderar, excluir), das feeds e do detalhe do
  showcase (paginamento, reações, capa adulta), do hook de lista e do
  cliente HTTP dos posts.
- **Site**: o blog da landing ganhou os estados vazio, falho (com retry),
  paginado, galeria, referência e data inválida.
- **Client**: a capa do post deixou de ser buscada na linha (camada de
  desenho) e passou a um hook na camada de telas
  (`useNewsPostCoverUrl`); o padding do chip de reação voltou à escala;
  as propriedades dos posts e as cotas novas do tier foram classificadas
  no sistema de ajuda; as seis rotas novas ganharam destino no mapa de
  ajuda contextual — as de leitura para a página da vitrine, as de
  escrita para uma página nova, `your-posts` ("Notícias e seus posts",
  en/pt); menu e stack passaram a esperar o `NewsDrawer`.
- **E2E**: removido o helper de aba não usado.

Todas as gates do `CONTRIBUTING.md` verdes: typecheck, lint (web e
client), `biome check`, `knip`, auditorias de docs e de versões, e a
cobertura de cada workspace com seus pisos intactos.

