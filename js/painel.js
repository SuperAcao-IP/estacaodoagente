/* ==========================================================================
   Estação do Agente · painel de uso
   --------------------------------------------------------------------------
   Separado do painel.html para a Content-Security-Policy poder bloquear
   script embutido (script-src 'self', sem 'unsafe-inline').

   Correções do ticket SDESI-10833:
   · 01 CSV Injection  -> celulaTexto() neutraliza fórmulas na exportação.
   · 02 Credenciais    -> a senha vai no corpo de um POST e fica só na memória
                          desta página (nunca na URL, nunca no sessionStorage).
   · 03 CSP permissiva -> todo texto vindo da API passa por esc() e todo
                          número por num() antes de entrar em innerHTML.
   ========================================================================== */
(function () {
  'use strict';

  /* ====================== AJUSTE AQUI ======================
     Se mudar, atualize também o connect-src em nginx-security-headers.conf. */
  var API = 'https://estacao-analytics.beatriz-ribas.workers.dev';
  /* ========================================================= */

  var $ = function (id) { return document.getElementById(id); };
  var dias = 30, dados = null;

  /* A senha vive só aqui dentro, enquanto a página estiver aberta. */
  var senha = '';

  /* Limpa resquício das versões anteriores, que guardavam a senha na aba. */
  try { sessionStorage.removeItem('est_senha'); } catch (e) { }

  var num = function (v) { var n = Number(v); return isFinite(n) ? n : 0; };
  var fmt = function (n) { return num(n).toLocaleString('pt-BR'); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  /* ---------- acesso ---------- */
  $('porta').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!API) { $('erroPorta').textContent = 'O painel ainda não está ligado ao servidor (constante API vazia em js/painel.js).'; return; }
    senha = $('senha').value.trim();
    $('senha').value = '';
    entrar();
  });
  $('sair').addEventListener('click', function () { senha = ''; location.reload(); });

  function entrar() {
    $('porta').classList.add('oculto');
    $('painel').classList.remove('oculto');
    $('acoesTopo').classList.remove('oculto');
    carregar();
  }
  function voltarPorta(msg) {
    senha = '';
    $('painel').classList.add('oculto');
    $('acoesTopo').classList.add('oculto');
    $('porta').classList.remove('oculto');
    $('erroPorta').textContent = msg;
  }

  [].forEach.call(document.querySelectorAll('.periodo button[data-dias]'), function (b) {
    b.addEventListener('click', function () {
      [].forEach.call(document.querySelectorAll('.periodo button[data-dias]'), function (o) { o.removeAttribute('aria-pressed'); });
      b.setAttribute('aria-pressed', 'true'); dias = +b.dataset.dias; carregar();
    });
  });
  $('atualizar').addEventListener('click', carregar);

  /* ---------- carga dos dados ----------
     A senha vai no corpo do POST. Nunca na URL: endereço completo fica em log
     da Cloudflare, de proxy e no histórico do navegador. */
  function carregar() {
    $('atualizado').textContent = 'Carregando…';
    fetch(API + '/dash', {
      method: 'POST',
      /* text/plain evita o pedido de verificação (preflight OPTIONS) do CORS:
         o corpo continua sendo JSON e o worker lê com request.json() do mesmo
         jeito, mas não é preciso mexer no CORS atual. */
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      cache: 'no-store',
      body: JSON.stringify({ senha: senha, dias: dias })
    })
      .then(function (r) {
        if (r.status === 401) throw new Error('SENHA');
        if (r.status === 429) throw new Error('MUITAS');
        if (!r.ok) throw new Error('resposta inesperada da API');
        return r.json().catch(function () { throw new Error('resposta inesperada da API'); });
      })
      .then(function (j) {
        dados = j; desenhar(j);
        $('atualizado').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      })
      .catch(function (e) {
        if (e.message === 'SENHA') { voltarPorta('Senha incorreta. Confira maiúsculas, minúsculas e espaços.'); return; }
        if (e.message === 'MUITAS') { voltarPorta('Muitas tentativas. Espere um pouco e tente de novo.'); return; }
        $('atualizado').textContent = 'Não carregou (' + e.message + '). Toque em Atualizar para tentar de novo.';
      });
  }

  function R(j, ev) { return (j.resumo || []).filter(function (x) { return x.ev === ev; })[0] || { total: 0, sessoes: 0 }; }

  /* ---------- listas ---------- */
  function lista(el, itens, opts) {
    opts = opts || {};
    var limite = opts.limite || 10, max = Math.max.apply(null, itens.map(function (i) { return num(i.v); }).concat([1]));
    if (!itens.length) { $(el).innerHTML = '<div class="vazio">' + esc(opts.vazio || 'Nada registrado no período.') + '</div>'; return; }
    function linhas(n) {
      return itens.slice(0, n).map(function (i) {
        var v = num(i.v);
        return '<div class="lin" title="' + esc(i.nome) + ' · ' + fmt(v) + '"><div class="nome">' + esc(i.nome) + (i.tag || '') + '</div>' +
          '<div class="trilho"><div class="preenche" data-p="' + Math.round(v / max * 100) + '"></div></div><div class="num">' + fmt(v) + '</div></div>';
      }).join('');
    }
    $(el).innerHTML = linhas(limite) + (itens.length > limite ? '<button class="mais">Ver todos (' + itens.length + ')</button>' : '');
    var m = $(el).querySelector('.mais');
    if (m) m.onclick = function () { $(el).innerHTML = linhas(itens.length); animar(el); };
    animar(el);
  }
  function animar(el) { requestAnimationFrame(function () { [].forEach.call($(el).querySelectorAll('.preenche'), function (p) { p.style.width = p.dataset.p + '%'; }); }); }

  var TIPOS = { whatsapp: 'WhatsApp', oportunidades: 'Oportunidades', documento: 'documento', site: 'site', video: 'vídeo' };

  function desenhar(j) {
    var vis = num(R(j, 'visitou').sessoes), telas = num(R(j, 'viu_tela').total), vid = R(j, 'abriu_video'), b = R(j, 'buscou');
    var sem = (j.buscas || []).reduce(function (s, x) { return s + num(x.sem_resultado); }, 0);
    $('k-sessoes').textContent = fmt(vis);
    $('k-sessoes-nota').textContent = (j.porDia || []).length ? 'em ' + j.porDia.length + (j.porDia.length === 1 ? ' dia' : ' dias') + ' com acesso' : 'nenhum acesso no período';
    $('k-telas').textContent = fmt(telas);
    $('k-telas-nota').textContent = vis ? (telas / vis).toFixed(1).replace('.', ',') + ' por sessão' : '';
    $('k-videos').textContent = fmt(vid.total);
    $('k-videos-nota').textContent = num(vid.sessoes) ? 'em ' + fmt(vid.sessoes) + ' sessões' : '';
    $('k-sem').textContent = fmt(sem);
    $('k-sem-nota').textContent = num(b.total) ? Math.round(sem / num(b.total) * 100) + '% de ' + fmt(b.total) + ' buscas' : 'nenhuma busca no período';

    grafico(j.porDia || [], j.desde, num(j.dias));

    var base = vis || 1;
    var passos = [['visitou', 'Entraram no site'], ['viu_tela', 'Navegaram pelas telas'], ['abriu_popup', 'Abriram um popup'],
    ['buscou', 'Usaram a busca'], ['abriu_video', 'Abriram um vídeo'], ['abriu_documento', 'Abriram um documento'], ['abriu_link', 'Saíram por um link']];
    $('l-caminho').innerHTML = passos.map(function (p) {
      var s = num(R(j, p[0]).sessoes), pct = Math.min(100, Math.round(s / base * 100));
      return '<div class="lin"><div class="nome">' + p[1] + '</div><div class="trilho"><div class="preenche" data-p="' + pct + '"></div></div>' +
        '<div class="num">' + fmt(s) + '</div><div class="pct">' + pct + '%</div></div>';
    }).join('');
    animar('l-caminho');

    lista('l-disp', (j.dispositivos || []).map(function (d) {
      var nome = d.disp ? String(d.disp).charAt(0).toUpperCase() + String(d.disp).slice(1) : 'Não identificado';
      return { nome: nome, v: num(d.sessoes) };
    }));
    lista('l-buscas', (j.buscas || []).map(function (x) {
      var s = num(x.sem_resultado), v = num(x.vezes);
      return { nome: x.termo, v: v, tag: s ? '<span class="tag alerta">' + (s === v ? 'sem resultado' : fmt(s) + '× sem resultado') + '</span>' : '' };
    }), { limite: 15, vazio: 'Ninguém usou a busca no período.' });
    var it = function (arr) { return (arr || []).map(function (x) { return { nome: x.item, v: num(x.vezes) }; }); };
    lista('l-telas', it(j.telas));
    lista('l-popups', it(j.popups));
    lista('l-videos', it(j.videos));
    var links = (j.documentos || []).map(function (x) { return { nome: x.item, v: num(x.vezes), tag: '<span class="tag">documento</span>' }; })
      .concat((j.links || []).map(function (x) { return { nome: x.item, v: num(x.vezes), tag: '<span class="tag">' + esc(TIPOS[x.tipo] || 'link') + '</span>' }; }))
      .sort(function (a, b) { return b.v - a.v; });
    lista('l-links', links);
  }

  /* ---------- gráfico de linha: sessões por dia ---------- */
  function grafico(pd, desde, ndias) {
    var mapa = {}; pd.forEach(function (d) { mapa[d.dia] = num(d.sessoes); });
    var serie = [], d0 = new Date(String(desde) + 'T12:00:00Z');
    if (!isFinite(d0.getTime()) || !ndias) { $('grafico').innerHTML = '<div class="vazio">Sem dados no período.</div>'; return; }
    for (var i = 0; i < ndias; i++) { var d = new Date(d0.getTime() + i * 864e5).toISOString().slice(0, 10); serie.push({ dia: d, v: mapa[d] || 0 }); }
    var W = 1000, H = 220, L = 36, Rm = 10, T = 12, B = 26, max = Math.max(4, Math.max.apply(null, serie.map(function (s) { return s.v; })));
    var passo = Math.pow(10, Math.floor(Math.log10(max))); var topo = Math.ceil(max / passo) * passo; if (topo / passo < 3) { passo /= 2; }
    var x = function (i) { return L + (serie.length < 2 ? 0 : i * (W - L - Rm) / (serie.length - 1)); };
    var y = function (v) { return T + (H - T - B) * (1 - v / topo); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Sessões por dia">';
    for (var g = 0; g <= topo; g += passo) {
      s += '<line x1="' + L + '" x2="' + (W - Rm) + '" y1="' + y(g) + '" y2="' + y(g) + '" stroke="#e6ecf2" stroke-width="1"/>' +
        '<text x="' + (L - 6) + '" y="' + (y(g) + 4) + '" font-size="11" text-anchor="end" fill="#7a8899">' + fmt(g) + '</text>';
    }
    var cada = Math.ceil(serie.length / 8);
    serie.forEach(function (p, i) {
      if (i % cada === 0 || i === serie.length - 1) {
        s += '<text x="' + x(i) + '" y="' + (H - 6) + '" font-size="11" text-anchor="' + (i === serie.length - 1 ? 'end' : i === 0 ? 'start' : 'middle') +
          '" fill="#7a8899">' + esc(p.dia.slice(8, 10) + '/' + p.dia.slice(5, 7)) + '</text>';
      }
    });
    var pts = serie.map(function (p, i) { return x(i).toFixed(1) + ',' + y(p.v).toFixed(1); }).join(' ');
    s += '<polygon points="' + L + ',' + y(0) + ' ' + pts + ' ' + x(serie.length - 1) + ',' + y(0) + '" fill="#1f6fc2" opacity=".10"/>';
    s += '<polyline points="' + pts + '" fill="none" stroke="#1f6fc2" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>';
    s += '<line id="cruz" x1="0" x2="0" y1="' + T + '" y2="' + y(0) + '" stroke="#13253d" stroke-width="1" opacity="0" vector-effect="non-scaling-stroke"/>';
    s += '<rect x="' + L + '" y="0" width="' + (W - L - Rm) + '" height="' + H + '" fill="transparent" id="alvo"/></svg>';
    var box = $('grafico'); box.innerHTML = s + '<div id="dica"></div>';
    var svg = box.querySelector('svg'), dica = $('dica'), cruz = box.querySelector('#cruz');
    function mover(ev) {
      var r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W;
      var i = Math.max(0, Math.min(serie.length - 1, Math.round((px - L) / ((W - L - Rm) / Math.max(1, serie.length - 1)))));
      var p = serie[i]; cruz.setAttribute('x1', x(i)); cruz.setAttribute('x2', x(i)); cruz.setAttribute('opacity', '.35');
      dica.style.left = (x(i) / W * r.width) + 'px'; dica.style.top = (y(p.v) / H * r.height) + 'px'; dica.style.opacity = 1;
      dica.textContent = p.dia.slice(8, 10) + '/' + p.dia.slice(5, 7) + ' · ' + fmt(p.v) + ' sessões';
    }
    svg.addEventListener('pointermove', mover);
    svg.addEventListener('pointerleave', function () { dica.style.opacity = 0; cruz.setAttribute('opacity', 0); });
  }

  /* ---------- resumo para o relatório ---------- */
  $('copiar').addEventListener('click', function () {
    if (!dados) return; var j = dados, b = this;
    var top = function (arr, n) { return (arr || []).slice(0, n).map(function (x, i) { return '  ' + (i + 1) + '. ' + x.item + ' (' + fmt(x.vezes) + ')'; }).join('\n'); };
    var semR = (j.buscas || []).filter(function (x) { return num(x.sem_resultado); }).slice(0, 10);
    var t = ['Estação do Agente · uso nos últimos ' + dias + ' dias (até ' + new Date().toLocaleDateString('pt-BR') + ')', '',
      fmt(R(j, 'visitou').sessoes) + ' acessos, ' + fmt(R(j, 'viu_tela').total) + ' telas vistas, ' + fmt(R(j, 'abriu_video').total) + ' vídeos abertos, ' +
      fmt(R(j, 'abriu_documento').total) + ' documentos abertos, ' + fmt(R(j, 'buscou').total) + ' buscas.', '',
      'Telas mais vistas:', top(j.telas, 5), '', 'Vídeos mais assistidos:', top(j.videos, 5)];
    if (semR.length) { t.push('', 'Buscas que não encontraram nada:'); semR.forEach(function (x, i) { t.push('  ' + (i + 1) + '. "' + x.termo + '" (' + fmt(x.sem_resultado) + ')'); }); }
    var txt = t.join('\n');
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { b.textContent = 'Resumo copiado'; })
      .catch(function () { b.textContent = 'Não foi possível copiar'; })
      .then(function () { setTimeout(function () { b.textContent = 'Copiar resumo para o relatório'; }, 2200); });
  });

  /* ---------- exportação em CSV ----------
     SDESI-10833 item 01: o termo é digitado por qualquer visitante do site.
     No ponto de saída ele vira texto, nunca fórmula do Excel/LibreOffice. */
  function celulaTexto(v) {
    var t = String(v == null ? '' : v)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')   // tabulação, quebra de linha e demais controles
      .replace(/^[\s  -​﻿]+/, '');  // espaços à esquerda escondem o gatilho
    if (/^[=+\-@＝＋－＠]/.test(t)) t = "'" + t;   // inclusive = + - @ de largura total
    return '"' + t.replace(/"/g, '""') + '"';
  }
  function celulaNum(v) { var n = Math.trunc(Number(v)); return isFinite(n) ? String(n) : '0'; }

  $('baixarBuscas').addEventListener('click', function () {
    if (!dados) return;
    var csv = ['Termo;Vezes;Sem resultado'].concat((dados.buscas || []).map(function (x) {
      return celulaTexto(x.termo) + ';' + celulaNum(x.vezes) + ';' + celulaNum(x.sem_resultado);
    }));
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'estacao-buscas-' + dias + 'dias.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  });
})();
