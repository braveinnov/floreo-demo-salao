# floreo-demo-salao

Demonstração pública da página de agendamento de um salão no Floreo, com dois salões fictícios. **Nada é enviado:** a agenda e o formulário rodam em modo de teste, dentro da própria página.

## O que é

- Oito páginas nas direções Terracota e Pêssego. Cada direção mostra o salão completo e o mínimo com a agenda aberta e fechada.
- A página não mora aqui. O build lê a revisão do modelo «classico» no repositório público [`braveinnov/floreo-modelos`](https://github.com/braveinnov/floreo-modelos), fixada pelo SHA, confere o sha256 do `page.html` e do `form.json` e para se não baterem. Depois, ele só preenche os dados dos salões fictícios.
- A página inicial apresenta a demonstração. As páginas dos salões usam `noindex`.

## O que não é

- Não é a página de um salão de verdade. Os nomes, os telefones (com o DDD 00, que não existe), os endereços e as redes são inventados, e nenhum link sai da página.
- Não é a publicação de verdade das páginas do Floreo. A demo só mostra como a página fica.

## Regras

- Toda mudança entra por pull request. Ninguém escreve direto na `main`.
- Nada de segredo, credencial, endereço interno ou dado de cliente.
- O workflow de publicação roda só no push na `main` e no disparo manual, com as actions de terceiros fixadas por SHA.

## Estado

Em construção: o código e a publicação chegam por pull request, com revisão.

## Gerar e testar

Use Node.js 22. Rode `npm ci --ignore-scripts --no-audit --no-fund` e `scripts/build`. Abra `site/index.html` a partir de um servidor estático. A agenda usa o bundle público 2.8.5 com integridade verificada pelo navegador e responde pelo mock. O formulário é gerado do `form.json` fixado e o envio recebe uma resposta em memória. Os links de contato, rotas e redes voltam ao topo da página pelo fragmento `#demo`.

```sh
npm test
npx --no-install playwright install chromium
npm run test:network
PLAYWRIGHT_CHANNEL=chrome npm run capture -- /caminho/das/capturas refinamento
```

O teste serve a demo em uma origem isolada da própria máquina, sob o mesmo prefixo do Pages. Ele percorre as oito páginas, verifica links e violações de CSP, conclui os dois fluxos em memória e registra o resultado de cada requisição. O workflow de prova de rede usa disparo manual. A política permite atributos de estilo usados nos botões do widget e a leitura de seu ícone SVG embutido por `data:`. O teste confere as duas diretivas, a URL exata do bundle, a integridade configurada e o carregamento das fontes locais de cada direção.

## Atualizar o pino

1. Escolha um commit de `braveinnov/floreo-modelos` e anote o SHA completo.
2. Baixe os dois arquivos públicos desse SHA e calcule seus hashes.

   ```sh
   sha='<SHA completo>'
   for path in classico/page.html classico/form.json; do
     printf '%s ' "$path"
     (set -o pipefail; curl -fsS "https://raw.githubusercontent.com/braveinnov/floreo-modelos/$sha/$path" | shasum -a 256) || exit 1
   done
   ```

3. Atualize `sha` e os dois hashes em `modelo.lock`. Rode `scripts/build` e a prova de rede. O build valida os bytes antes de gerar o site. Após o merge do modelo, refaça o pino para o commit mesclado.

Terracota usa DM Serif Text e Instrument Sans. Pêssego usa Bricolage Grotesque e DM Sans. As fontes e licenças OFL acompanham as respectivas folhas de tema. A capa foi gerada no Pencil e o monograma foi desenhado para o salão fictício.
