import type { HelpPage } from '@/src/content/help/types';
const page: HelpPage = {
  id: 'your-posts',
  title: 'Linha do tempo, Notícias e seus posts',
  summary:
    'Leia as notícias oficiais de um servidor e os posts dos autores, reaja a eles e escreva posts seus.',
  keywords: [
    'notícias',
    'post',
    'linha do tempo',
    'teaser',
    'anúncio',
    'reação',
    'rascunho',
    'publicar',
  ],
  blocks: [
    { type: 'heading', level: 2, text: 'O que é' },
    {
      type: 'paragraph',
      text: 'Um servidor tem dois tipos de posts. As Notícias são escritas por seus administradores: anúncios do próprio servidor, marcados com o selo Admin. A Linha do tempo é escrita pelos autores: teasers de uma história, trabalho em andamento ou uma palavra aos seus leitores. Ambos vivem na área de Linha do tempo do app, em duas abas, e no site público de um servidor.',
    },
    { type: 'heading', level: 2, text: 'Para que serve' },
    {
      type: 'example',
      title: 'Exemplo',
      text: 'Você está terminando um capítulo e quer que os leitores esperando por ele saibam. Você escreve um post, anexa a arte de uma cena, marca a história que ele anuncia e o publica na sua Linha do tempo. Um leitor reage com o emote de fogo — e você sabe que a espera vale a pena.',
    },
    { type: 'heading', level: 2, text: 'Como fazer' },
    { type: 'paragraph', text: 'Para ler os posts de um servidor que você registrou:' },
    { type: 'path', segments: ['Menu principal', 'Linha do tempo'] },
    {
      type: 'list',
      items: [
        'A aba Linha do tempo abre os posts de todos os autores; a aba Notícias abre os posts oficiais dos administradores.',
        'A página de um autor também lista apenas os posts dele.',
        'Para reagir, entre primeiro na sua conta naquele servidor. Um emote por conta e post: reagir de novo com outro o substitui, com o mesmo o remove.',
      ],
    },
    {
      type: 'paragraph',
      text: 'Para escrever um post seu, você precisa de uma conta naquele servidor e de um plano que permita posts:',
    },
    { type: 'path', segments: ['Menu principal', 'Linha do tempo'] },
    {
      type: 'steps',
      items: [
        'O + no cabeçalho da Linha do tempo abre o editor (entre primeiro em um servidor). Escolha o servidor, escreva o título e o texto e ligue a mídia só se o post tiver imagens. Um post pode ficar como rascunho até estar pronto; publicar o coloca na sua Linha do tempo, do mais novo para o mais antigo.',
        'Marcar uma de suas histórias liga o post a ela, como teaser. O post é independente: não sincroniza com a história e não conta para nenhum limite dela.',
        'Quando uma história é marcada, a sua marca de conteúdo adulto é lida ao vivo e decide a do post. Sem história marcada, vale o interruptor de conteúdo adulto do editor.',
        'Seu plano decide quantos posts você pode publicar por dia, quantas imagens um post pode ter e quão grandes elas podem ser. O editor avisa quando um limite seria ultrapassado.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      text: 'Editar um post publicado mantém seu lugar na Linha do tempo e ganha a marca "Editado". Não existe despublicar: um post pode ser editado, ou removido por um administrador, mas nunca é retirado em silêncio.',
    },
    { type: 'heading', level: 2, text: 'O que isso afeta em outros lugares' },
    {
      type: 'paragraph',
      text: 'Posts pertencem ao servidor, não à sua lista de histórias: nunca aparecem nas suas histórias, nunca sincronizam como conteúdo de história, e remover um não toca na história que ele marcava. Posts oficiais de Notícias nunca aparecem na Linha do tempo de um autor — são a voz do servidor, não de uma pessoa.',
    },
    {
      type: 'seeAlso',
      pages: ['browse-showcase', 'your-profile', 'publish-story', 'account-limits'],
    },
  ],
};
export default page;
