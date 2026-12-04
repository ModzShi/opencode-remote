export type CatalogKind = 'skill' | 'plugin' | 'tool' | 'prompt';

export interface CatalogItem {
  id: string;
  name: string;
  kind: CatalogKind;
  repo: string;
  description: string;
  /** Por que vale a pena, em uma linha. */
  why: string;
  /** Texto que vai para o compositor do chat. */
  use: string;
}

const skillPrompt = (name: string, repo: string, id: string) =>
  `Quero instalar a skill "${name}" de ${repo} no meu OpenCode.\n\n` +
  `1. Leia o README e os arquivos SKILL.md do repositório.\n` +
  `2. Crie a skill em .opencode/skills/${id}/SKILL.md (ou na pasta global de skills que este PC usa) com frontmatter name e description.\n` +
  `3. Traga os scripts e referências necessários, mantendo caminhos relativos ao SKILL.md.\n` +
  `4. Antes de gravar, mostre o conteúdo e o diff exato e peça minha confirmação.\n` +
  `5. No fim, rode /api/skill e confirme que ela apareceu.`;

const pluginPrompt = (name: string, repo: string) =>
  `Quero instalar o plugin "${name}" (${repo}) no meu OpenCode.\n\n` +
  `Leia o README e descubra o nome exato do pacote e a forma de instalação.\n` +
  `Antes de alterar qualquer arquivo, mostre o diff que você pretende aplicar em opencode.json (ou opencode.jsonc) e peça minha confirmação.\n` +
  `Depois de instalar, reinicie o servidor do OpenCode e confirme em /api/plugin que ele carregou sem erro.`;

const toolPrompt = (name: string, repo: string) =>
  `Quero configurar o MCP "${name}" (${repo}) no meu OpenCode.\n\n` +
  `Leia o README e identifique o comando, as variáveis de ambiente e os requisitos.\n` +
  `Mostre o bloco exato de configuração ("mcp" no opencode.json) e o diff antes de aplicar. Não invente tokens: se precisar de uma chave, pare e me peça.\n` +
  `Depois de configurar, reinicie o servidor e valide que as ferramentas do MCP aparecem.`;

const promptPrompt = (name: string, repo: string, body: string) =>
  `Use o padrão "${name}" de ${repo} como base para esta tarefa:\n\n${body}\n\n` +
  `Adapte o padrão ao meu projeto e ao contexto atual. Não copie exemplos literalmente sem antes verificar os arquivos reais.`;

export const CATALOG: CatalogItem[] = [
  {
    id: 'superpowers',
    name: 'Superpowers',
    kind: 'skill',
    repo: 'https://github.com/obra/superpowers',
    description: 'Pacote de skills de engenharia: planejamento, TDD, depuração e revisão.',
    why: 'Um dos conjuntos de skills mais usados com agentes de código.',
    use: skillPrompt('Superpowers', 'https://github.com/obra/superpowers', 'superpowers'),
  },
  {
    id: 'anthropic-skills',
    name: 'Anthropic Skills',
    kind: 'skill',
    repo: 'https://github.com/anthropics/skills',
    description: 'Skills oficiais para documentos, planilhas, apresentações e frontend.',
    why: 'Referência oficial de SKILL.md, com exemplos prontos e testados.',
    use: skillPrompt('Anthropic Skills', 'https://github.com/anthropics/skills', 'anthropic-skills'),
  },
  {
    id: 'awesome-agent-skills',
    name: 'Awesome Agent Skills',
    kind: 'skill',
    repo: 'https://github.com/VoltAgent/awesome-agent-skills',
    description: 'Catálogo com centenas de skills da comunidade, organizado por área.',
    why: 'Bom para descobrir uma skill específica sem vasculhar o GitHub.',
    use: skillPrompt('Awesome Agent Skills', 'https://github.com/VoltAgent/awesome-agent-skills', 'awesome-agent-skills'),
  },
  {
    id: 'opencode',
    name: 'OpenCode oficial',
    kind: 'plugin',
    repo: 'https://github.com/sst/opencode',
    description: 'Repositório oficial: plugins de exemplo, agentes e a API do servidor.',
    why: 'A fonte mais confiável para entender o que o seu OpenCode suporta.',
    use: pluginPrompt('OpenCode oficial', 'https://github.com/sst/opencode'),
  },
  {
    id: 'awesome-opencode',
    name: 'Awesome OpenCode',
    kind: 'plugin',
    repo: 'https://github.com/awesome-opencode/awesome-opencode',
    description: 'Lista curada de plugins, temas e extensões para o OpenCode.',
    why: 'Atalho para as extensões que a comunidade está usando de verdade.',
    use: pluginPrompt('Awesome OpenCode', 'https://github.com/awesome-opencode/awesome-opencode'),
  },
  {
    id: 'opencode-notifier',
    name: 'OpenCode Notifier',
    kind: 'plugin',
    repo: 'https://github.com/mohak34/opencode-notifier',
    description: 'Notificações de desktop quando o agente termina ou precisa de você.',
    why: 'Útil quando você deixa uma tarefa longa rodando.',
    use: pluginPrompt('OpenCode Notifier', 'https://github.com/mohak34/opencode-notifier'),
  },
  {
    id: 'oh-my-opencode',
    name: 'Oh My OpenCode',
    kind: 'plugin',
    repo: 'https://github.com/code-yeongyu/oh-my-opencode',
    description: 'Orquestração de agentes, hooks e automações avançadas para OpenCode.',
    why: 'Traz recursos de orquestração que não existem no core.',
    use: pluginPrompt('Oh My OpenCode', 'https://github.com/code-yeongyu/oh-my-opencode'),
  },
  {
    id: 'mcp-servers',
    name: 'MCP Servers oficiais',
    kind: 'tool',
    repo: 'https://github.com/modelcontextprotocol/servers',
    description: 'Servidores MCP de referência: filesystem, git, fetch e memória.',
    why: 'A base oficial para dar novas ferramentas ao agente.',
    use: toolPrompt('MCP Servers oficiais', 'https://github.com/modelcontextprotocol/servers'),
  },
  {
    id: 'github-mcp',
    name: 'GitHub MCP',
    kind: 'tool',
    repo: 'https://github.com/github/github-mcp-server',
    description: 'Acesso a issues, pull requests, código e ações do GitHub via MCP.',
    why: 'Integra o agente ao fluxo real de repositórios.',
    use: toolPrompt('GitHub MCP', 'https://github.com/github/github-mcp-server'),
  },
  {
    id: 'playwright-mcp',
    name: 'Playwright MCP',
    kind: 'tool',
    repo: 'https://github.com/microsoft/playwright-mcp',
    description: 'Navegação e testes de interface com um navegador real via MCP.',
    why: 'Ótimo para validar telas e reproduzir bugs de frontend.',
    use: toolPrompt('Playwright MCP', 'https://github.com/microsoft/playwright-mcp'),
  },
  {
    id: 'context7',
    name: 'Context7',
    kind: 'tool',
    repo: 'https://github.com/upstash/context7',
    description: 'Documentação atualizada de bibliotecas direto no contexto do agente.',
    why: 'Reduz alucinação de API e versão em projetos grandes.',
    use: toolPrompt('Context7', 'https://github.com/upstash/context7'),
  },
  {
    id: 'fabric',
    name: 'Fabric Patterns',
    kind: 'prompt',
    repo: 'https://github.com/danielmiessler/fabric',
    description: 'Coleção de padrões de prompt para análise, escrita e código.',
    why: 'Prompts testados para tarefas recorrentes, fáceis de adaptar.',
    use: promptPrompt(
      'Fabric Patterns',
      'https://github.com/danielmiessler/fabric',
      'Analise a tarefa, escolha o padrão mais adequado e explique brevemente por que ele se aplica.'
    ),
  },
  {
    id: 'awesome-chatgpt-prompts',
    name: 'Awesome ChatGPT Prompts',
    kind: 'prompt',
    repo: 'https://github.com/f/awesome-chatgpt-prompts',
    description: 'Biblioteca clássica de prompts para papéis e tarefas específicas.',
    why: 'Ampla cobertura e exemplos curtos para adaptar rapidamente.',
    use: promptPrompt(
      'Awesome ChatGPT Prompts',
      'https://github.com/f/awesome-chatgpt-prompts',
      'Assuma o papel mais útil para o que vou pedir, diga qual papel escolheu e depois execute a tarefa.'
    ),
  },
  {
    id: 'prompt-engineering-guide',
    name: 'Prompt Engineering Guide',
    kind: 'prompt',
    repo: 'https://github.com/dair-ai/Prompt-Engineering-Guide',
    description: 'Técnicas de prompting, avaliação e raciocínio passo a passo.',
    why: 'Referência técnica para prompts mais confiáveis.',
    use: promptPrompt(
      'Prompt Engineering Guide',
      'https://github.com/dair-ai/Prompt-Engineering-Guide',
      'Reescreva minha solicitação aplicando as técnicas mais adequadas do guia e explique as escolhas em duas linhas.'
    ),
  },
  {
    id: 'mattpocock-skills',
    name: 'Matt Pocock Skills',
    kind: 'skill',
    repo: 'https://github.com/mattpocock/skills',
    description: 'Skills de TypeScript, testes e refatoração com foco em código legível.',
    why: 'Padrões práticos de quem ensina TypeScript para uma legião de devs.',
    use: skillPrompt('Matt Pocock Skills', 'https://github.com/mattpocock/skills', 'mattpocock-skills'),
  },
  {
    id: 'vercel-agent-skills',
    name: 'Vercel Agent Skills',
    kind: 'skill',
    repo: 'https://github.com/vercel-labs/agent-skills',
    description: 'Skills oficiais da Vercel para React, Next.js, design e deploy.',
    why: 'Referência atualizada para projetos web modernos e edge.',
    use: skillPrompt('Vercel Agent Skills', 'https://github.com/vercel-labs/agent-skills', 'vercel-agent-skills'),
  },
  {
    id: 'mcp-inspector',
    name: 'MCP Inspector',
    kind: 'tool',
    repo: 'https://github.com/modelcontextprotocol/inspector',
    description: 'Inspetor oficial para testar servidores MCP, ferramentas e recursos.',
    why: 'Debug real de MCP antes de plugar o servidor no dia a dia.',
    use: toolPrompt('MCP Inspector', 'https://github.com/modelcontextprotocol/inspector'),
  },
  {
    id: 'awesome-claude-code',
    name: 'Awesome Claude Code',
    kind: 'prompt',
    repo: 'https://github.com/hesreallyhim/awesome-claude-code',
    description: 'Coleção curada de comandos, hooks, skills e fluxos para agentes.',
    why: 'Um dos maiores diretórios de padrões prontos para copiar e adaptar.',
    use: promptPrompt(
      'Awesome Claude Code',
      'https://github.com/hesreallyhim/awesome-claude-code',
      'Escolha os padrões mais úteis para a tarefa, adapte ao meu projeto e mostre o que mudou antes de aplicar.'
    ),
  },
];
