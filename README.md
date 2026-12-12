# floreo-demo-salao

Demonstração pública da página de agendamento de um salão no Floreo, com dois salões fictícios. **Nada é enviado:** a agenda e o formulário rodam em modo de teste, dentro da própria página.

## O que é

- Quatro páginas: um salão completo e um salão mínimo, cada um com a agenda aberta e com a agenda fechada.
- A página não mora aqui. O build lê a revisão do modelo «classico» no repositório público [`braveinnov/floreo-modelos`](https://github.com/braveinnov/floreo-modelos), fixada pelo SHA, confere o sha256 do `page.html` e do `form.json` e para se não baterem. Depois, ele só preenche os dados dos salões fictícios.
- Toda página traz uma faixa de demonstração no topo e não é indexada pelos buscadores.

## O que não é

- Não é a página de um salão de verdade. Os nomes, os telefones (com o DDD 00, que não existe), os endereços e as redes são inventados, e nenhum link sai da página.
- Não é a publicação de verdade das páginas do Floreo. A demo só mostra como a página fica.

## Regras

- Toda mudança entra por pull request. Ninguém escreve direto na `main`.
- Nada de segredo, credencial, endereço interno ou dado de cliente.
- O workflow de publicação roda só no push na `main` e no disparo manual, com as actions de terceiros fixadas por SHA.

## Estado

Em construção: o código e a publicação chegam por pull request, com revisão.
