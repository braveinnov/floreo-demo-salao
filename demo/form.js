import { setupAgenda } from './agenda.js';

const form = document.querySelector('#demo-form');
const status = form.querySelector('[role="status"]');
const endpoint = form.action;
const message = 'Demonstração: nada foi enviado';
const nativeFetch = window.fetch.bind(window);

window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  if (url.href === endpoint && method.toUpperCase() === 'POST') {
    return Promise.resolve(Response.json({ message }, { status: 202 }));
  }
  return nativeFetch(input, init);
};

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const response = await fetch(endpoint, { method: 'POST', body: new FormData(form) });
    const receipt = await response.json();
    status.textContent = receipt.message;
    form.reset();
  } catch {
    status.textContent = 'Não foi possível simular o pedido. Tente novamente.';
  } finally {
    button.disabled = false;
  }
});

setupAgenda(form.closest('.agenda-window'), (fragment) => fragment === '#tpl-request');
