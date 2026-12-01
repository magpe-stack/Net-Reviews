# NetReviews

**Monitor contínuo da qualidade da sua conexão de internet.** Funciona no navegador, no celular e no computador, e pode ser instalado na tela inicial como um aplicativo (PWA). Ele mede, dá uma **nota de 0 a 10** e guarda o histórico para você comparar lugares e horários.

- App online: <https://magpe-stack.github.io/Net-Reviews/>
- Código: <https://github.com/magpe-stack/Net-Reviews>

---

## Sumário

1. [Para que serve](#1-para-que-serve)
2. [Primeiros passos](#2-primeiros-passos)
3. [Conhecendo a tela](#3-conhecendo-a-tela)
4. [O menu (hambúrguer)](#4-o-menu-hambúrguer)
5. [Como a medição funciona](#5-como-a-medição-funciona)
6. [Como a nota é calculada](#6-como-a-nota-é-calculada)
7. [Perfis de conexão](#7-perfis-de-conexão)
8. [Servidores](#8-servidores)
9. [Salvar e Abrir](#9-salvar-e-abrir)
10. [Ajustes](#10-ajustes)
11. [Instalar como aplicativo](#11-instalar-como-aplicativo)
12. [Receitas de uso](#12-receitas-de-uso)
13. [Limitações e perguntas frequentes](#13-limitações-e-perguntas-frequentes)
14. [Privacidade](#14-privacidade)
15. [Para quem quer mexer no código](#15-para-quem-quer-mexer-no-código)

---

## 1. Para que serve

Sua internet "está boa"? Depende do momento e do lugar. O NetReviews testa a conexão o tempo todo, em vários servidores diferentes, e resume tudo em um número fácil de entender. Ele serve para:

- ver se o Wi-Fi de casa, do trabalho ou de um café está estável;
- comparar a rede do Wi-Fi com o 4G/5G;
- flagrar quedas e lentidão que passam despercebidas;
- guardar evidências (arquivos JSON/CSV) para mostrar à operadora.

## 2. Primeiros passos

1. Abra o app no navegador.
2. Toque em **▶ Iniciar**.
3. Em poucos segundos aparece a primeira nota. Deixe rodando para o histórico crescer.
4. Quando quiser guardar o resultado, abra o menu (☰) e toque no ícone de **disquete** (Salvar).

Pronto. Todo o resto é opcional.

## 3. Conhecendo a tela

| Área | O que mostra |
|---|---|
| **Cartão da nota** | A nota atual (ex.: `8,7`), o nome do estado (Ruim, Regular, Boa, Excelente), uma barra de progresso e quatro indicadores: **Latência**, **Perda**, **Jitter** e **Média hoje**. A cor do cartão acompanha a qualidade. |
| **Controles** | Botão **Iniciar/Pausar**, seletor do **Perfil ativo** e o atalho de **Ajustes**. |
| **Agora** | Qual servidor está sendo testado, qual é o próximo, quando este mesmo servidor volta à vez e a fila completa com a última latência de cada um. |
| **Gráfico** | Barras com a latência (eixo esquerdo) e linha com a nota (eixo direito) das últimas 60 medições. Barras vermelhas indicam falha ou timeout. |
| **Histórico recente** | Tabela com as últimas 30 medições: hora, servidor, latência, status e nota. |

O canto superior direito mostra o estado de rede informado pelo navegador (**Online/Offline**) e o botão do menu.

### Escala da nota

| Nota | Estado | Cor |
|---|---|---|
| 8,5 a 10,0 | Excelente | Verde |
| 6,5 a 8,4 | Boa | Azul-turquesa |
| 4,0 a 6,4 | Regular | Âmbar |
| 0,1 a 3,9 | Ruim | Vermelho |
| 0,0 (nenhuma resposta) | Sem conexão | Vinho |

> A nota é exibida **apenas como número** (por exemplo `7,4`), sem "/10".

## 4. O menu (hambúrguer)

O botão **☰** no topo abre um painel com **8 botões só de ícones**, organizados em **4 pares** (duas colunas, quatro linhas). Passe o mouse (ou mantenha o dedo) sobre um ícone para ver o nome dele.

| Linha | Esquerda | Direita |
|---|---|---|
| **1 · Arquivo** | 💾 **Salvar**: grava o histórico em arquivo | 📂 **Abrir**: carrega um arquivo salvo |
| **2 · Tela** | ⛶ **Tela cheia**: entra e sai do modo tela cheia | 🌙/☀️ **Claro/Escuro**: alterna o tema |
| **3 · Configuração** | 👤 **Perfis**: gerencia os perfis de conexão | 🗄️ **Servidores**: edita a lista de servidores |
| **4 · Ajuda** | 🐙 **GitHub**: abre o projeto no GitHub | 📖 **Manual**: abre este manual |

Como usar:

- Toque no **☰** para abrir; toque fora do painel ou aperte **Esc** para fechar.
- **Salvar, Abrir, Perfis, Servidores, GitHub e Manual** fecham o menu depois do toque.
- **Tela cheia** e **Claro/Escuro** deixam o menu aberto, para você ver o efeito na hora.
- O ícone de tela cheia muda quando você está em tela cheia (mostra "sair"), e o de tema mostra a lua no modo claro e o sol no modo escuro.

### Modo claro / escuro

Por padrão o app **segue o tema do seu aparelho**. Ao tocar em Claro/Escuro você escolhe um tema manualmente, e essa escolha **fica gravada** neste aparelho.

### Tela cheia

Útil para deixar o app aberto num tablet ou monitor como painel. Em alguns navegadores de iPhone/iPad a tela cheia não existe; nesse caso, **instale o app** na tela inicial (seção 11), que já abre sem barras.

## 5. Como a medição funciona

Navegadores **não conseguem fazer ping ICMP** (o "ping" clássico). Por isso o NetReviews mede o **tempo de resposta HTTP/HTTPS** de arquivos pequenos (favicons, páginas `generate_204`, etc.). Esse tempo representa bem a ida e volta até o servidor e é o que você sente ao navegar.

**Fila alternada.** O app testa **um servidor por vez**, em sequência, e volta ao primeiro quando termina a lista:

- no modo **Automático** (padrão), o intervalo se ajusta para que **cada servidor seja testado exatamente 1 vez por minuto**. Com 12 servidores, isso dá **1 medição a cada 5 s**;
- no modo **Fixo de 5 s**, o intervalo é sempre de 5 s, e o ciclo completo dura `nº de servidores × 5 s`.

Cada medição termina em um destes estados:

| Status | Significado |
|---|---|
| **OK** | O servidor respondeu dentro do tempo limite. |
| **Timeout** | Não respondeu a tempo (padrão: 3 s). |
| **Falha** | Erro de rede (DNS, conexão recusada, bloqueio). |
| **Offline** | O navegador informou que o aparelho está sem rede. |

> Um servidor que falha sozinho derruba pouco a nota. Várias falhas seguidas, em servidores diferentes, indicam problema real na sua conexão.

## 6. Como a nota é calculada

A nota usa as **últimas 12 medições** do perfil (cerca de 1 minuto no modo automático) e dá **mais peso às mais recentes**. Ela combina três fatores:

```
nota = 10 × sucesso² × (0,7 × latência + 0,3 × estabilidade)
```

- **Sucesso:** a fração de medições que responderam. Falhas pesam muito, porque o valor entra ao quadrado.
- **Latência:** até **80 ms** vale o máximo; a nota cai de forma suave até **2000 ms**, que zera esse fator.
- **Estabilidade (jitter):** a variação da latência entre duas medições seguidas do **mesmo servidor**. Uma variação média de 300 ms ou mais zera esse fator.

A nota é recalculada a cada medição. O indicador **Média hoje** é a média das notas registradas desde as 00:00.

## 7. Perfis de conexão

Um perfil é um "rótulo" para o lugar ou a rede que você está testando: **Casa**, **Trabalho**, **4G/5G Rua**, **Café**, etc. As medições e o histórico ficam **separados por perfil**.

Abra o menu e toque em 👤 **Perfis** para:

- **Adicionar:** digite o nome e toque em *Adicionar*. O novo perfil já fica ativo.
- **Trocar:** toque em *Usar* ou escolha o perfil no seletor **Perfil ativo** da tela principal.
- **Renomear:** edite o nome diretamente na lista e saia do campo.
- **Excluir:** toque em *Excluir*. Isso apaga as medições daquele perfil **neste aparelho** (arquivos já salvos não são afetados). É preciso manter ao menos um perfil.

> Dica: troque de perfil **antes** de mudar de rede (por exemplo, ao sair do Wi-Fi para o 4G), para que as medições não se misturem.

## 8. Servidores

Abra o menu e toque em 🗄️ **Servidores**. O app já vem com **12 servidores** variados: Cloudflare (2), Google (2), Wikipedia, GitHub, AWS, jsDelivr, Microsoft, Apple, Fastly e Mozilla.

Na janela você pode:

- **Ativar/desativar** cada servidor pela caixa de seleção;
- **Editar** nome e URL;
- **Adicionar** novos com *+ Adicionar* e **remover** com ✕;
- **Restaurar padrões** para voltar à lista original;
- tocar em **Aplicar** para salvar. A fila recomeça do primeiro servidor.

Boas práticas para URLs:

- use **HTTPS** e arquivos **leves** (favicon, `generate_204`, `cdn-cgi/trace`);
- evite páginas pesadas, que medem o download e não a latência;
- quanto mais servidores ativos, mais espaçadas ficam as medições no modo automático.

## 9. Salvar e Abrir

### Salvar (💾)

Gera um arquivo com o histórico, no padrão de nome:

```
netreviews_AAAA-MM-DD_perfil.json      (um perfil)
netreviews_AAAA-MM-DD.json             (todos os perfis)
```

Exemplo: `netreviews_2026-12-01_casa.json`.

**Lógica diária**

- **No mesmo dia**, salvar de novo **atualiza o arquivo do dia** (em vez de criar dezenas de cópias).
- **No dia seguinte**, o app gera um arquivo novo com a **nova data**.

> **Como a substituição funciona:** no **Chrome e Edge para computador**, escolha uma pasta em *Ajustes → Escolher pasta*: o app passa a gravar direto nela e sobrescreve o arquivo do dia. Nos demais navegadores (celular, Safari, Firefox) o arquivo é **baixado**, e o navegador pode criar cópias como `arquivo (1).json`.

O JSON traz o resumo (quantidade, período, taxa de sucesso, nota média), a lista de servidores e todas as medições. O formato **CSV** usa `;` como separador e abre direto no Excel/Planilhas.

### Abrir (📂)

Carrega um arquivo `.json` ou `.csv` salvo pelo NetReviews, mesmo de outro dia ou **de outro aparelho**.

- O histórico é **restaurado** e as novas medições **se somam** a ele.
- Medições que já existem não são duplicadas.
- Os perfis do arquivo são recriados (ou reaproveitados, se o nome já existir).
- O monitoramento começa automaticamente, continuando a partir do histórico carregado.

## 10. Ajustes

Toque em **⚙️ Ajustes** na tela principal.

| Opção | Para que serve |
|---|---|
| **Cadência** | *Automática* (cada servidor 1× por minuto) ou *Fixa* (1 medição a cada 5 s). |
| **Timeout por medição** | Tempo máximo de espera, de 500 a 10 000 ms (padrão 3000). |
| **Formato ao salvar** | JSON, CSV ou os dois. |
| **O que salvar** | Só o perfil ativo ou todos os perfis. |
| **Manter histórico local por** | Quantos dias o app guarda no aparelho (1 a 365; padrão 14). Medições mais antigas são apagadas sozinhas. |
| **Manter a tela ligada** | Evita que a tela apague enquanto monitora (se o navegador suportar). |
| **Pasta de salvamento** | Pasta para gravar os arquivos diretamente (Chrome/Edge no computador). |
| **Apagar histórico do perfil ativo** | Remove as medições do perfil atual deste aparelho. |

## 11. Instalar como aplicativo

O NetReviews é um **PWA**: pode ficar na tela inicial, abrir em janela própria e carregar a interface mesmo sem internet (as medições, claro, precisam de rede).

- **Android (Chrome):** toque em **Instalar app** no topo, ou menu do navegador → *Instalar aplicativo*.
- **iPhone/iPad (Safari):** botão Compartilhar → *Adicionar à Tela de Início*.
- **Computador (Chrome/Edge):** ícone de instalação na barra de endereço, ou o botão **Instalar app**.

## 12. Receitas de uso

**Testar a rede de casa por um dia**
1. Perfil *Casa* → **Iniciar** → deixe o aparelho ligado na tomada e com a tela ligada.
2. À noite, **Salvar**. Compare a **Média hoje** com outros dias.

**Comparar Wi-Fi e 4G**
1. Crie os perfis *Wi-Fi* e *4G*.
2. Meça 10 minutos em cada, trocando de perfil ao trocar de rede.
3. Compare as notas e a perda nos dois perfis.

**Provar problemas à operadora**
1. Deixe rodando durante o horário problemático.
2. **Salvar** em JSON + CSV (Ajustes → Formato).
3. Envie os arquivos ou imprima o resumo.

**Continuar o teste em outro aparelho**
1. No aparelho A: **Salvar**.
2. Passe o arquivo ao aparelho B e use **Abrir**. A progressão continua de onde parou.

**Painel de parede**
1. Instale o app, ative **Tela cheia** e **Manter a tela ligada**.
2. Escolha o tema escuro para não cansar a vista.

## 13. Limitações e perguntas frequentes

**É um ping de verdade?** Não. É o tempo de resposta HTTP, que inclui um pouco de processamento do servidor. Serve muito bem para comparar redes e horários, mas os números não são idênticos aos de um ping ICMP.

**Em segundo plano, o app continua medindo?** O app usa um agendador próprio para resistir a isso, mas o sistema (principalmente celulares) pode suspender abas e apps inativos. Para monitorar por horas, mantenha o app aberto e a tela ligada.

**Por que um servidor aparece com falha e os outros não?** Pode ser bloqueio de rede, extensão de bloqueio de anúncios ou instabilidade do próprio servidor. Desative-o em *Servidores* se for recorrente.

**Os dados vão para algum lugar?** Não. Veja a próxima seção.

**Perdi o histórico ao limpar o navegador.** O histórico fica no armazenamento do navegador. Use **Salvar** regularmente.

**A tela cheia não funciona no meu iPhone.** O Safari do iPhone não oferece tela cheia para páginas. Instale o app na tela inicial.

## 14. Privacidade

- Tudo roda **no seu aparelho**. Não há servidor próprio, conta, cadastro nem rastreamento.
- As únicas conexões feitas são os **testes** para os servidores da lista (sem cookies e sem enviar dados seus).
- Histórico e configurações ficam no `IndexedDB` e no `localStorage` do navegador. Os arquivos salvos só existem onde você os guardar.

## 15. Para quem quer mexer no código

Projeto em HTML, CSS e JavaScript puro, sem dependências nem etapa de build.

```
Net-Reviews/
├── index.html      # estrutura da tela, menu e diálogos
├── styles.css      # estilos, temas claro/escuro, menu
├── app.js          # medição, nota, perfis, salvar/abrir, menu, tema
├── sw.js           # service worker (interface offline)
├── manifest.json   # metadados do PWA
└── icons/          # ícones SVG e PNG (incluindo maskable)
```

Para rodar localmente, sirva a pasta por HTTP:

```bash
python3 -m http.server 8000
# abra http://localhost:8000
```

Ao alterar arquivos do app, aumente o número de `CACHE` em `sw.js` (ex.: `netreviews-v3`) para que os aparelhos recebam a nova versão.

---

Feito com ❤️ para quem só quer saber se a internet está boa de verdade.
