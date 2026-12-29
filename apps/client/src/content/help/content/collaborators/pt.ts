import type { HelpPage } from '@/src/content/help/types';
const page: HelpPage = {
  id: 'collaborators',
  title: 'Escrevendo junto',
  summary: 'Convide amigos para ler ou editar uma história sincronizada.',
  keywords: ['colaborador', 'dono', 'escritor', 'leitor', 'papel personalizado'],
  blocks: [
    { type: 'heading', level: 2, text: 'O que é' },
    {
      type: 'paragraph',
      text: 'Colaboradores são amigos que aceitaram um convite para uma história enviada a um servidor. O dono controla o acesso; escritores editam; leitores consultam. Nada chega aos dispositivos do amigo antes que ele aceite.',
    },
    { type: 'heading', level: 2, text: 'Para que serve' },
    {
      type: 'example',
      title: 'Exemplo',
      text: 'Você mantém o papel de dono, convida Joana como escritora para preencher cenas e Leo como leitor para acompanhar a revisão.',
    },
    { type: 'heading', level: 2, text: 'Como fazer' },
    {
      type: 'steps',
      items: [
        'Envie a história a um servidor e torne-se amigo da pessoa nesse mesmo servidor.',
        'Abra Menu da história › Configurações da história.',
        'Na área de colaboradores, escolha um amigo e o papel desejado e toque em Convidar.',
        'O amigo aceita ou recusa em Gerenciar Amizades; até lá o convite aparece como pendente, e você pode trocar o papel oferecido ou cancelá-lo.',
        'Para leitores, ative Permitir comentários de leitores se quiser que eles comentem campos.',
        'Altere o papel ou remova o colaborador a qualquer momento. Remover tira o acesso: o colaborador é avisado e a cópia da história nos aparelhos dele é removida - na hora, se estiver conectado, ou na próxima sincronização.',
        'Quem colabora pode sair por conta própria: nas Configurações de uma história de outra pessoa, toque em Sair desta história. O acesso é perdido, a cópia neste aparelho é removida e o dono pode convidar de novo.',
      ],
    },
    { type: 'heading', level: 2, text: 'Papéis personalizados' },
    {
      type: 'paragraph',
      text: 'Em vez dos papéis simples de escritor e leitor, o dono pode definir papéis personalizados em Configurações da história › Papéis personalizados: para cada tipo de conteúdo, se quem tem o papel pode editá-lo, apenas vê-lo ou não vê-lo. Um papel personalizado é atribuído a um colaborador como qualquer outro papel. Vínculos e partes seguem as linhas para que apontam - um vínculo personagem-cena é tão visível quanto seu personagem e sua cena - por isso não precisam de configuração própria. As alterações valem na próxima sincronização de cada pessoa; o conteúdo já baixado continua no aparelho dela até lá.',
    },
    { type: 'heading', level: 2, text: 'O que isso afeta em outros lugares' },
    {
      type: 'paragraph',
      text: 'Escritores podem alterar o conteúdo conforme o acesso da história; leitores não editam. Comentários, favoritos públicos e sincronização mostram dados dos colaboradores quando os recursos correspondentes estão ativos. Um plano pode limitar quantos colaboradores uma história tem, leitores e escritores igualmente, sem contar o dono: um convite além desse limite espera o dono aumentá-lo ou alguém sair.',
    },
    {
      type: 'callout',
      tone: 'warning',
      text: 'Um escritor removido, ou que sai, perde a cópia nos seus aparelhos junto com qualquer edição que ainda não tinha chegado ao servidor. Desfazer uma amizade faz o mesmo em todas as histórias que vocês dois compartilhavam.',
    },
    {
      type: 'paragraph',
      text: 'Você não precisa atualizar nada: em todos os seus aparelhos a lista de colaboradores se atualiza sozinha quando alguém aceita, sai, é removido ou tem o papel alterado.',
    },
    { type: 'seeAlso', pages: ['friends', 'comments', 'sync-basics', 'story-settings'] },
  ],
};
export default page;
