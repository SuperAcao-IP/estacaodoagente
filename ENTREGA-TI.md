# Estação do Agente | Entrega para TI FGV

Aplicação HTML estática servida por `nginxinc/nginx-unprivileged:alpine`, no mesmo padrão do frontend
Angular (ASP.NET Zero): `nginx.conf` completo em `/etc/nginx/nginx.conf` e headers de segurança em
`nginx-security-headers.conf` (`/etc/nginx/security-headers.conf`).

- Processo com `USER 101` (non-root); configuração e conteúdo pertencem ao root, somente leitura para o nginx.
- Porta interna **8443 com TLS** (`listen 8443 ssl`), TLS 1.2/1.3 e somente suítes ECDHE + AEAD.
- Os certificados **devem ser montados** em `/etc/nginx/certs/site.crt` e `/etc/nginx/certs/site.key`,
  legíveis pelo UID 101. Sem eles o nginx não sobe.
- Quem publica a 443 é o mapeamento do host/orquestrador (`-p 443:8443`, `targetPort: 8443`). Com o F5 na
  frente, a conexão F5 → contêiner também é HTTPS (o pool aponta para a 8443 com SSL).
- Headers de segurança (ESI): HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy,
  Permissions-Policy, Cross-Origin-Opener-Policy e Content-Security-Policy própria deste site.
- O Bamboo poderá construir a imagem a partir do Dockerfile na raiz.
- HTTP/2 não está ligado: a diretiva mudou de forma entre versões do nginx e quem termina a
  conexão do usuário é o F5. Para ligar, acrescentar `http2 on;` ao `server` (nginx 1.25.1+).

## Construção e teste

Gerar um certificado autoassinado só para o teste local (fora do repositório):

```sh
mkdir -p /tmp/estacao-certs
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj "/CN=localhost" \
  -keyout /tmp/estacao-certs/site.key -out /tmp/estacao-certs/site.crt
chmod 644 /tmp/estacao-certs/site.*
```

```sh
docker build -t estacao-do-agente:teste .
docker run --rm -p 8443:8443 -v /tmp/estacao-certs:/etc/nginx/certs:ro estacao-do-agente:teste
```

Abrir https://localhost:8443/ (aceitando o certificado autoassinado) e verificar https://localhost:8443/healthz.

Conferências:

- `docker run --rm --entrypoint id estacao-do-agente:teste` deve mostrar `uid=101`.
- `curl -ks https://localhost:8443/healthz` deve responder `ok`.
- `curl -kI https://localhost:8443/` deve trazer os headers de segurança e `Cache-Control: no-cache, no-store, must-revalidate`.
- No console do navegador (index.html e painel.html) não deve haver bloqueios de Content-Security-Policy.
- Exportação do painel: buscar `=1+1` na Estação, aguardar 2 segundos, baixar o CSV no painel e abrir no Excel. A
  célula deve aparecer como o texto `'=1+1`, e não como o resultado `2`.

## Content-Security-Policy

A CSP libera apenas o que o site usa: os próprios `.js` e `.css`, Google Fonts (Montserrat), o atributo `style=`
das telas geradas do Figma e a API de estatísticas (`https://estacao-analytics.beatriz-ribas.workers.dev`).

- `script-src 'self'`, **sem `'unsafe-inline'`**: nenhum `<script>` embutido, atributo `onclick=` ou link
  `javascript:` executa. O script do painel fica em `js/painel.js`.
- `<style>` embutido também é bloqueado (`style-src-elem`): o estilo do painel fica em `css/painel.css`. Continua
  liberado só o atributo `style=` (`style-src-attr 'unsafe-inline'`), de que as telas do Figma precisam para
  posicionar cada elemento.

Se o endereço da API mudar (constante `API` em `js/estatisticas.js` e `js/painel.js`), atualize também o
`connect-src` em `nginx-security-headers.conf`.

## Apontamentos de segurança (ESI, ticket SDESI-10833)

| # | Apontamento | Correção |
|---|---|---|
| 01 | CSV Injection (ALTA) | A exportação do painel (`js/painel.js`) trata cada termo como texto: tira tabulações e quebras de linha, põe um apóstrofo antes do que começa por `=`, `+`, `-` ou `@` (inclusive depois de espaços e nas versões de largura total), põe o campo entre aspas com as aspas internas dobradas e grava os números como inteiros. A coleta (`js/estatisticas.js`) também tira os caracteres de controle e limita o termo a 100 caracteres. |
| 02 | Exposição de credenciais (ALTA) | A senha do painel saiu da URL (`GET /dash?k=<senha>`, que fica em logs da Cloudflare, de proxies e do navegador) e vai no corpo de um `POST`. Também deixou de ser gravada no `sessionStorage`: fica só na memória da página. **Depende do ajuste na API descrito abaixo.** |
| 03 | CSP permissiva (BAIXA) | `script-src 'self'`, sem `'unsafe-inline'` (veja acima). Os pontos do painel que usam `innerHTML` passam todo texto da API por escape e todo número por conversão numérica. |

### Ajuste necessário na API de estatísticas (Cloudflare Worker), antes de publicar

O worker não está neste repositório. Hoje ele só aceita `GET /dash?k=<senha>`; esta versão do painel envia:

```http
POST /dash
Content-Type: text/plain;charset=UTF-8

{"senha": "<senha do painel>", "dias": 30}
```

O corpo é JSON (`await request.json()` lê normalmente). O `Content-Type` é `text/plain`
de propósito: é um dos tipos que o navegador não submete a verificação prévia (preflight
`OPTIONS`), então o worker só precisa da rota `POST`, sem nenhuma mudança no CORS.

- Resposta `200`: o mesmo JSON de hoje (`desde`, `dias`, `resumo`, `porDia`, `buscas`, ...).
- Resposta `401` com `{"erro":"senha"}` para senha errada, como hoje. Opcional: `429` para excesso de tentativas
  (o painel mostra "Muitas tentativas").

Enquanto o worker não for ajustado, o painel desta versão mostra "Não carregou (resposta inesperada da API)".
O site em si (telas, busca, coleta de uso) não depende do ajuste.

Ordem de publicação:

1. Worker: passar a aceitar `POST /dash` (o `GET` antigo pode continuar por enquanto, para o painel publicado
   seguir funcionando).
2. Publicar esta versão do site em homologação e conferir o painel.
3. Worker: remover o `GET /dash?k=`.
4. **Trocar a senha do painel.** A atual trafegou na URL e pode estar em logs da Cloudflare, de proxies e no
   histórico dos navegadores: deve ser considerada exposta.

Exemplo para o worker (adaptar ao código real; o nome do secret e do helper `json` podem ser outros):

```js
if (url.pathname === '/dash' && request.method === 'POST') {
  let corpo;
  try { corpo = await request.json(); } catch { return json({ erro: 'corpo' }, 400); }
  if (!(await senhaConfere(String(corpo.senha || ''), env.SENHA_PAINEL))) return json({ erro: 'senha' }, 401);
  const dias = [7, 30, 90, 365].includes(Number(corpo.dias)) ? Number(corpo.dias) : 30;
  // ... mesma consulta de hoje, com Cache-Control: no-store na resposta ...
}

// Comparação em tempo constante (os resumos SHA-256 têm o mesmo tamanho, exigência do timingSafeEqual).
async function senhaConfere(recebida, esperada) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([recebida, esperada].map(s => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}
```

Recomendações para o worker:

- Guardar a senha como secret (`wrangler secret put`), nunca no código.
- Limitar tentativas em `/dash`, por exemplo com o Rate Limiting da Cloudflare.
- Restringir `Access-Control-Allow-Origin` aos endereços do site (homologação e produção) em vez de `*`.
- Ao gravar uma busca, também tirar os caracteres de controle e limitar o termo a 100 caracteres. Isso reforça a
  proteção, mas não substitui a da exportação, porque qualquer um pode enviar eventos direto para a API.
- Hospedar a API numa conta Cloudflare da FGV ou num domínio da FGV. O endereço atual (`*.beatriz-ribas.workers.dev`)
  é de uma conta pessoal, fora do controle da FGV, e expõe o nome de uma pessoa.

## Cache

Os arquivos não têm hash de conteúdo no nome (`js/app.js`, `dados/telas.js`, ...), então os assets usam
`Cache-Control: no-cache` (o navegador guarda e revalida a cada acesso, recebendo 304 quando nada mudou) e as
páginas HTML não são guardadas. Assim uma nova publicação aparece imediatamente.

Validar o painel de estatísticas e as dependências externas no ambiente de homologação.

Publicar via branch/merge request após inspeção do repositório existente.
