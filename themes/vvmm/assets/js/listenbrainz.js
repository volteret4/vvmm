/*
 * <lb-escuchas>: últimas escuchas de ListenBrainz, al estilo de lastfm-widgets.com
 * pero con la API pública de ListenBrainz (sin clave, con CORS) y el aspecto del tema vvmm.
 *
 * Atributos:
 *   user      usuario de ListenBrainz (obligatorio)
 *   tracks    escuchas a mostrar (por defecto 50, máximo 100)
 *   interval  segundos entre actualizaciones (por defecto 60, mínimo 30; 0 = no actualizar)
 *   modo      "lista" (por defecto) o "tira" (fila compacta de portadas, para la portada)
 *   indice    URL de /index.json para enlazar los discos que tienen ficha en el blog
 *   enlace    (tira) URL de la página con la lista completa
 * Clases: "sin-discos" no agrupa por disco; "sin-cabecera" quita la cabecera.
 */
(function () {
  'use strict';
  if (customElements.get('lb-escuchas')) return;

  var API = 'https://api.listenbrainz.org/1/user/';
  var LB = 'https://listenbrainz.org/';
  var nf = new Intl.NumberFormat('es-ES');
  var indices = {};

  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) {
    return (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/\s*[\(\[][^\)\]]*(edition|deluxe|remaster|reissue|edición|version)[^\)\]]*[\)\]]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // Fecha de una escucha, por días del calendario del visitante (no por horas redondeadas,
  // que llamaban «ayer» a lo de anteayer por la noche): «hace 5 min», «hace 3 h» (solo
  // hoy y hasta 6 h), «hoy, 9:15», «ayer, 21:12», «lun, 21:12» (esta semana), «2 dic» y
  // «2 dic 2025».
  var fHora = new Intl.DateTimeFormat('es-ES', { hour: 'numeric', minute: '2-digit' });
  var fSemana = new Intl.DateTimeFormat('es-ES', { weekday: 'short' });
  var fDia = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
  var fDiaAnyo = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  function diasAtras(d, hoy) {
    var a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var b = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    return Math.round((b - a) / 864e5); // round: los días de cambio de hora tienen 23 o 25 h
  }
  function hace(ts) {
    var ahora = new Date(), d = new Date(ts * 1000);
    var s = Math.round(ahora / 1000 - ts);
    if (s < 60) return 'ahora';
    if (s < 3600) return 'hace ' + Math.floor(s / 60) + ' min';
    var dias = diasAtras(d, ahora);
    if (s < 6 * 3600 && dias === 0) return 'hace ' + Math.floor(s / 3600) + ' h';
    if (dias === 0) return 'hoy, ' + fHora.format(d);
    if (dias === 1) return 'ayer, ' + fHora.format(d);
    if (dias < 7) return fSemana.format(d).replace('.', '') + ', ' + fHora.format(d);
    return (d.getFullYear() === ahora.getFullYear() ? fDia : fDiaAnyo).format(d).replace('.', '');
  }
  function fecha(ts) {
    return new Date(ts * 1000).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' });
  }
  function getJSON(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) {
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return r.json();
    });
  }
  // Índice del blog (artista+disco -> ficha), compartido entre widgets
  function indice(url) {
    if (!url) return Promise.resolve({});
    if (!indices[url]) {
      indices[url] = getJSON(url).then(function (d) {
        var m = {};
        d.forEach(function (x) {
          if (x.s !== 'd' && x.s !== 'c') return;
          var k = norm(x.a) + '|' + norm(x.b);
          if (!m[k] || x.s === 'd') m[k] = x;
        });
        return m;
      }).catch(function () { return {}; });
    }
    return indices[url];
  }

  // Normaliza una escucha de la API
  function escucha(l, ahora) {
    var t = l.track_metadata || {};
    var mm = t.mbid_mapping || {};
    var ai = t.additional_info || {};
    var artista = t.artist_name || '';
    if (mm.artists && mm.artists.length) {
      artista = mm.artists.map(function (a) { return a.artist_credit_name + (a.join_phrase || ''); }).join('');
    }
    var rel = mm.caa_release_mbid || mm.release_mbid || ai.release_mbid || '';
    var portada = '';
    if (mm.caa_release_mbid && mm.caa_id) portada = 'https://coverartarchive.org/release/' + mm.caa_release_mbid + '/' + mm.caa_id + '-250.jpg';
    else if (rel) portada = 'https://coverartarchive.org/release/' + rel + '/front-250';
    return {
      ts: l.listened_at || 0,
      ahora: !!ahora,
      cancion: mm.recording_name || t.track_name || '',
      artista: artista,
      disco: t.release_name || '',
      grabacion: mm.recording_mbid || ai.recording_mbid || '',
      lanzamiento: rel,
      artistaMbid: (mm.artist_mbids || ai.artist_mbids || [])[0] || '',
      portada: portada,
      dur: ai.duration_ms || (ai.duration ? ai.duration * 1000 : 0)
    };
  }

  // Agrupa escuchas seguidas del mismo disco (como las cabeceras de álbum de lastfm-widgets)
  function agrupar(lista, porDisco) {
    var g = [];
    lista.forEach(function (e) {
      var k = norm(e.artista) + '|' + norm(e.disco);
      var ult = g[g.length - 1];
      if (porDisco && e.disco && ult && ult.k === k) { ult.items.push(e); if (!ult.portada) ult.portada = e.portada; }
      else g.push({ k: k, disco: e.disco, artista: e.artista, portada: e.portada, lanzamiento: e.lanzamiento, items: [e] });
    });
    return g;
  }

  function img(src, alt, cls) {
    if (!src) return '<span class="' + cls + ' lb-sin"></span>';
    return '<img class="' + cls + '" src="' + esc(src) + '" alt="' + esc(alt) + '" loading="lazy" width="250" height="250"' +
      ' onerror="this.outerHTML=\'<span class=&quot;' + cls + ' lb-sin&quot;></span>\'">';
  }
  var ONDAS = '<i class="lb-ondas" aria-hidden="true"><b></b><b></b><b></b></i>';

  class LbEscuchas extends HTMLElement {
    connectedCallback() {
      if (this._listo) return;
      this._listo = true;
      this.user = (this.getAttribute('user') || '').trim();
      this.tracks = Math.min(100, Math.max(1, parseInt(this.getAttribute('tracks'), 10) || 50));
      var iv = this.getAttribute('interval');
      iv = iv === null ? 60 : parseInt(iv, 10) || 0;
      this.interval = iv > 0 ? Math.max(30, iv) : 0;
      this.modo = this.getAttribute('modo') === 'tira' ? 'tira' : 'lista';
      this.classList.add('lb', 'lb-m-' + this.modo);
      if (!this.user) { this.innerHTML = '<p class="lb-nota">Falta el usuario de ListenBrainz.</p>'; return; }
      this.datos = { listens: [], ahora: null, total: null };
      if (!this.innerHTML.trim()) this.innerHTML = '<p class="lb-nota">Cargando escuchas…</p>';
      this.cargar(true);
      var self = this;
      if (this.interval) {
        this._timer = setInterval(function () { if (!document.hidden) self.cargar(false); }, this.interval * 1000);
        this._vis = function () { if (!document.hidden && Date.now() - self._ultima > self.interval * 1000) self.cargar(false); };
        document.addEventListener('visibilitychange', this._vis);
      }
      // los «hace N min» se refrescan solos aunque no haya escuchas nuevas
      this._reloj = setInterval(function () { self.querySelectorAll('time[data-ts]').forEach(function (t) { t.textContent = hace(+t.dataset.ts); }); }, 30000);
    }
    disconnectedCallback() {
      clearInterval(this._timer); clearInterval(this._reloj);
      if (this._vis) document.removeEventListener('visibilitychange', this._vis);
      this._listo = false;
    }
    cargar(primera) {
      var self = this, u = API + encodeURIComponent(this.user);
      this._ultima = Date.now();
      var n = this.modo === 'tira' ? Math.max(this.tracks, 40) : this.tracks;
      var pedidos = [
        getJSON(u + '/listens?count=' + n),
        getJSON(u + '/playing-now').catch(function () { return null; }),
        primera && this.modo === 'lista' ? getJSON(u + '/listen-count').catch(function () { return null; }) : Promise.resolve(null),
        indice(this.getAttribute('indice'))
      ];
      return Promise.all(pedidos).then(function (r) {
        var p = r[0].payload || {};
        self.datos.listens = (p.listens || []).map(function (l) { return escucha(l); });
        var pn = r[1] && r[1].payload && r[1].payload.listens || [];
        self.datos.ahora = pn.length ? escucha(pn[0], true) : null;
        if (r[2] && r[2].payload) self.datos.total = r[2].payload.count;
        self.blog = r[3] || {};
        self.pintar();
      }).catch(function (e) {
        if (primera) self.innerHTML = '<p class="lb-nota">No se pudieron cargar las escuchas de ListenBrainz.</p>';
        if (window.console) console.warn('lb-escuchas', e);
      });
    }
    ficha(artista, disco) {
      return disco && this.blog ? this.blog[norm(artista) + '|' + norm(disco)] : null;
    }
    pintar() {
      var lista = this.datos.listens.slice();
      var ah = this.datos.ahora;
      // «sonando ahora» va arriba; si ya está como escucha reciente, no se duplica
      if (ah) lista.unshift(ah);
      if (this.modo === 'tira') return this.pintarTira(lista);
      var html = '';
      if (!this.classList.contains('sin-cabecera')) {
        html += '<header class="lb-cab">' +
          '<a class="lb-logo" href="' + LB + 'user/' + encodeURIComponent(this.user) + '/" target="_blank" rel="noopener" title="Perfil en ListenBrainz">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 4.5 11.5 0v24L3 19.5z" fill="#eb743b"/><path d="M21 4.5 12.5 0v24l8.5-4.5z" fill="#353070"/></svg></a>' +
          '<div><b><a href="' + LB + 'user/' + encodeURIComponent(this.user) + '/" target="_blank" rel="noopener">' + esc(this.user) + '</a></b>' +
          '<small>' + (this.datos.total != null ? nf.format(this.datos.total) + ' escuchas en ListenBrainz' : 'en ListenBrainz') + '</small></div>' +
          (ah ? '<span class="lb-vivo">' + ONDAS + 'sonando</span>' : '') +
          '</header>';
      }
      var grupos = agrupar(lista, !this.classList.contains('sin-discos'));
      html += '<ol class="lb-lista">';
      var self = this;
      grupos.forEach(function (g) {
        var f = self.ficha(g.artista, g.disco);
        var enlace = f ? f.u : (g.lanzamiento ? LB + 'release/' + g.lanzamiento + '/' : '');
        if (g.items.length > 1) {
          html += '<li class="lb-disco">' +
            '<div class="lb-dcab">' + img(g.portada || (f && f.i), g.disco, 'lb-port') +
            '<div><small>' + g.items.length + ' canciones seguidas</small>' +
            '<b>' + (enlace ? '<a href="' + esc(enlace) + '"' + (f ? '' : ' target="_blank" rel="noopener"') + '>' + esc(g.disco) + '</a>' : esc(g.disco)) + '</b>' +
            '<span>' + esc(g.artista) + '</span>' +
            (f ? '<a class="lb-blog" href="' + esc(f.u) + '">' + (f.s === 'd' ? 'reseña en vvmm' : 'en la colección') + '</a>' : '') +
            '</div></div><ol>' + g.items.map(function (e) { return self.fila(e, false); }).join('') + '</ol></li>';
        } else {
          html += self.fila(g.items[0], true, f);
        }
      });
      html += '</ol>';
      if (!lista.length) html += '<p class="lb-nota">Sin escuchas todavía.</p>';
      html += '<footer class="lb-pie"><a href="' + LB + 'user/' + encodeURIComponent(this.user) + '/" target="_blank" rel="noopener">ver en ListenBrainz ↗</a>' +
        (this.interval ? '<span>se actualiza cada ' + (this.interval >= 60 ? Math.round(this.interval / 60) + ' min' : this.interval + ' s') + '</span>' : '') + '</footer>';
      this.innerHTML = html;
    }
    fila(e, conPortada, f) {
      var t = e.ahora ? '<span class="lb-ya">' + ONDAS + 'ahora</span>'
        : '<time data-ts="' + e.ts + '" datetime="' + new Date(e.ts * 1000).toISOString() + '" title="' + esc(fecha(e.ts)) + '">' + hace(e.ts) + '</time>';
      var nombre = e.grabacion
        ? '<a href="https://musicbrainz.org/recording/' + esc(e.grabacion) + '" target="_blank" rel="noopener">' + esc(e.cancion) + '</a>'
        : esc(e.cancion);
      var sub = conPortada
        ? '<span>' + esc(e.artista) + (e.disco ? ' · ' + (f ? '<a class="lb-enblog" href="' + esc(f.u) + '" title="' + (f.s === 'd' ? 'reseña en vvmm' : 'en la colección') + '">' + esc(e.disco) + '</a>' : esc(e.disco)) : '') + '</span>'
        : '';
      return '<li class="lb-pista' + (e.ahora ? ' lb-on' : '') + (conPortada ? '' : ' lb-dentro') + '">' +
        (conPortada ? img(e.portada || (f && f.i), e.disco, 'lb-mini') : '') +
        '<div class="lb-txt"><b>' + nombre + '</b>' + sub + '</div>' + t + '</li>';
    }
    pintarTira(lista) {
      // discos distintos, en orden de escucha
      var vistos = {}, discos = [], self = this;
      lista.forEach(function (e) {
        var k = norm(e.artista) + '|' + norm(e.disco || e.cancion);
        if (vistos[k]) { vistos[k].n++; return; }
        vistos[k] = { e: e, n: 1 };
        discos.push(vistos[k]);
      });
      var max = this.tracks;
      var mas = this.getAttribute('enlace');
      var html = '<div class="lb-tcab"><small>' + (this.datos.ahora ? ONDAS + 'sonando ahora' : 'lo último que ha sonado') + '</small>' +
        (mas ? '<a href="' + esc(mas) + '">todas las escuchas →</a>' : '') + '</div><ul class="lb-tira">';
      discos.slice(0, max).forEach(function (d) {
        var e = d.e, f = self.ficha(e.artista, e.disco);
        var href = f ? f.u : (mas || LB + 'user/' + encodeURIComponent(self.user) + '/');
        html += '<li' + (e.ahora ? ' class="lb-on"' : '') + '><a href="' + esc(href) + '" title="' + esc(e.artista + ' — ' + (e.disco || e.cancion)) + '">' +
          '<div class="sleeve">' + img(e.portada || (f && f.i), e.disco, 'lb-port') + (d.n > 1 ? '<span class="plays">' + d.n + '</span>' : '') + '</div>' +
          '<div class="cap"><b>' + esc(e.disco || e.cancion) + '</b><span>' + esc(e.artista) + '</span>' +
          (e.ahora ? '<time class="lb-ya">' + ONDAS + 'ahora</time>' : '<time data-ts="' + e.ts + '">' + hace(e.ts) + '</time>') +
          '</div></a></li>';
      });
      html += '</ul>';
      if (!discos.length) html = '';
      this.innerHTML = html;
      this.hidden = !discos.length;
    }
  }
  customElements.define('lb-escuchas', LbEscuchas);
})();
