# Estúdio de Avatares

Plataforma tipo Ravatar: vários avatares AI, cada um com personalidade, conhecimento e línguas próprias.
Fala-se com eles por voz ou texto e respondem na língua da pessoa.

## Arrancar
Duplo clique em `iniciar.bat` (abre http://localhost:3100). Precisa do Node 20 ou superior.
A opção `--use-system-ca` é necessária na rede Capgemini, por causa da inspeção TLS.

## Azure App Service
Usar App Service Linux com Node 24 LTS e arrancar com `npm start`. Nas definições da aplicação, configurar `AVATAR_DATA_DIR=/home/data`; o App Service mantém os ficheiros nesse caminho entre reinícios e implementações. Configurar também as chaves Azure OpenAI e Speech como variáveis de ambiente, nunca no repositório. As credenciais do ServiceNow podem ser definidas em `SERVICENOW_CLIENT_ID` e `SERVICENOW_CLIENT_SECRET`.

Para uma demonstração pública, definir `PUBLIC_GUEST_MODE=true`. Os visitantes podem consultar o catálogo e conversar sem início de sessão. Para também permitir que qualquer visitante crie, edite e apague avatares, definir `PUBLIC_AVATAR_EDITOR=true`. Nesse modo, qualquer pessoa com o endereço pode alterar nomes, aparências, instruções e notas; as conversas não são guardadas e o chat não executa integrações. Os uploads/documentos e ações de integração continuam protegidos. Há um limite global de 20 pedidos de chat por minuto, que não substitui alertas e limites de gastos nos serviços de IA.

Para voltar a restringir a edição, definir `PUBLIC_AVATAR_EDITOR=false` e configurar **App Service → Authentication** com Microsoft Entra. Manter o acesso anónimo permitido para o catálogo e o chat público; nesse modo, só sessões Entra autenticadas podem administrar os avatares.

Manter uma instância enquanto os dados forem guardados em ficheiros. Para escalar ou servir vários escritores em simultâneo, migrar os dados para uma base de dados e armazenamento de objetos.

## Como funciona
| Peça | Serviço |
|---|---|
| Cérebro de cada avatar | GPT-5.1 (Foundry), com persona, instruções e conhecimento próprios |
| Ouvir | Azure Speech STT contínuo (mãos-livres), com deteção automática da língua em cada frase |
| Falar | Vozes neurais Azure, uma por língua (feminina ou masculina) |
| Vídeo | Azure Text-to-Speech Avatar em tempo real (WebRTC) |

Os avatares ficam guardados em `data/avatars.json` e são editados na própria interface.

## Funcionalidades
- **Conversa mãos-livres:** toca-se no microfone uma vez e depois é só falar. O avatar deteta a língua de cada frase (até 10) e não se ouve a si próprio enquanto fala. **Esc** ou "Interromper" corta a resposta.
- **Conhecimento:** no editor de cada avatar carregam-se PDF, Word, TXT ou páginas web. Até 60 mil carateres vai tudo para o modelo; acima disso, os documentos curtos vão inteiros e dos longos só os excertos relevantes. O texto fica em `data/docs/<avatar>/`.
- **Ecrã inteiro:** botão no canto do palco. **Modo quiosque** para eventos: `http://localhost:3100/?quiosque=<id do avatar>` (há uma ligação em cada cartão de "Os meus avatares"). Mostra um ecrã de entrada, conversa só por voz e, ao fim de 90 s sem ninguém falar, fecha a sessão e volta ao início, para poupar minutos de vídeo.
- **Conversas:** cada conversa fica registada (só texto, sem áudio) em `data/conversations/`, com o avatar, a data, a duração, as línguas e a transcrição. Consulta-se no separador **Conversas**, com filtro por avatar; cada conversa pode ser apagada. Num quiosque público, convém avisar os visitantes de que as conversas são registadas (RGPD).
- **Cenários:** os avatares de corpo inteiro são recortados do fundo verde e mostrados sobre um cenário (Capgemini, Estúdio, Claro, Azul, Lounge), com legendas.

## Ativar o avatar em vídeo
Está ligado ao recurso `goncaloaiteam-resource` em `swedencentral`, que suporta avatar em vídeo. Se o `.env` apontar para uma região sem avatar, a app cai para **só voz**.
Para mudar de recurso: no `.env`, definir `SPEECH_KEY` e `SPEECH_REGION` (ex.: `westeurope`, `swedencentral`) e reiniciar.

Catálogo: 55 avatares oficiais (21 de corpo inteiro e 34 retratos fotorrealistas VASA; 32 estão escondidos na lista HIDDEN, ficam 23 visíveis), definidos em `public/catalog.js`, com imagens em `public/catalog/`. Alguns estilos da Lisa só existem em vídeo vertical; a app trata disso sozinha. A subscrição limita as sessões de vídeo em simultâneo: depois de fechar uma conversa, o lugar demora cerca de 1 minuto a libertar.
Para um avatar com a cara de uma pessoa real, há o *Custom Avatar*, que exige pedido de acesso à Microsoft.
Depois de aprovado, acrescenta-se ao catálogo em `public/catalog.js`.

## Qualidade e fiabilidade do vídeo
- Os avatares de corpo inteiro pedem à Azure só a zona da pessoa (corte 864x1080 no servidor) a 4 Mbps.
- **Luz estável:** o vídeo da Azure alterna entre dois níveis de luminosidade (~4%) de poucos em poucos segundos, em toda a imagem. O browser mede a luz da pessoa em cada fotograma e puxa-a para a média dos últimos 4 s (medido: de 11 saltos visíveis em 25 s para 0). Aplica-se também aos retratos.
- **Sem lugar livre no serviço de vídeo** (erro 4429, sessões em simultâneo): a app espera e tenta de novo sozinha, com contagem decrescente, até ~90 s.
- **Vídeo cortado por inatividade:** a conversa mantém-se e o vídeo religa sozinho na pergunta seguinte (ou no botão "Religar já").
- Uma pergunta nova cancela a resposta anterior que ainda esteja a chegar.
- Diagnóstico: `http://localhost:3100/?semrecorte` mostra o vídeo original, com o fundo verde, sem recorte nem correção de luz.
- Cenário predefinido: **Capgemini** (azul da marca); o ecrã de entrada do quiosque usa as mesmas cores.

## Avatar com cara própria (Custom Avatar)
Pedido de acesso em https://aka.ms/customneural; criação no Microsoft Foundry (https://ai.azure.com, Customizations > Text to Speech Avatar).
O treino só existe em `westeurope`, `westus2` e `southeastasia`; depois copia-se o modelo para `swedencentral`.
A Microsoft recomenda roupa sem logótipos nem marcas visíveis. O alojamento é pago enquanto o avatar estiver publicado.

## Próximos passos
- Publicar em Azure Static Web Apps com Functions, como o Portfólio, com login @capgemini.com
- Guardar os avatares em Azure Table Storage em vez de ficheiro
- Melhorar a pesquisa nos documentos (RAG com embeddings em vez de palavras-chave)
- Avatar com cara própria (Custom Avatar), depois de aprovado pela Microsoft
