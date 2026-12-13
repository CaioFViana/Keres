import type { StoryDevicePage } from '@/src/content/story-devices/types';
const page: StoryDevicePage = {
  id: 'kill-your-darlings',
  title: 'Matar os queridinhos',
  summary: 'Corte as passagens que você mais ama quando a história não precisa delas.',
  keywords: [
    'matar os queridinhos',
    'matar seus queridinhos',
    'kill your darlings',
    'kill your darling',
    'corte',
    'apagar cenas',
    'revisao',
    'faulkner',
  ],
  blocks: [
    { type: 'heading', level: 2, text: 'O que é' },
    {
      type: 'paragraph',
      text: 'O conselho atribuído a Faulkner: esteja pronto para apagar a passagem de que você mais se orgulha quando ela não serve à história. Um queridinho não é escrita ruim — é escrita cujo encanto substituiu a sua função. Se uma cena amada não muda nada para o personagem, o enredo ou o leitor, a beleza dela é o único motivo para continuar ali, e isso não é motivo.',
    },
    { type: 'heading', level: 2, text: 'Quando usar' },
    {
      type: 'list',
      items: [
        'Uma cena encanta você, mas a história permanece no mesmo lugar por causa dela.',
        'Um personagem, uma piada ou uma imagem atravessa vários capítulos sem nunca importar.',
        'O ritmo cai justamente onde você estava mais satisfeito com a prosa.',
        'Você defende uma passagem pelo som dela, não pelo que ela faz.',
      ],
    },
    {
      type: 'example',
      title: 'Exemplo',
      text: 'Uma tempestade no mar, escrita com amor, abre o romance — e nada no enredo precisa de clima de novo. O capítulo não é cortado por ser fraco; é cortado porque a história começa de verdade dois capítulos depois, e a tempestade só estava ali para ser admirada.',
    },
    { type: 'heading', level: 2, text: 'Armadilhas' },
    {
      type: 'list',
      items: [
        'Cortar tudo o que apenas corre o risco de ser amado, e terminar com uma história à qual ninguém se apega.',
        'Apagar o queridinho em vez de dar trabalho a ele.',
        'Confundir um problema de ritmo com um queridinho: às vezes a passagem está boa e o que está ao redor dela é que não está.',
      ],
    },
    { type: 'seeAlso', pages: ['pacing', 'iceberg-theory', 'scene-and-sequel', 'show-dont-tell'] },
  ],
};
export default page;
