/* nucleo.js — esquema común de Agendapp y Planificador (schema 2).
   ESTE ARCHIVO DEBE SER IDÉNTICO EN LOS DOS REPOS. Si cambias uno, copia el otro.

   Reglas que no se rompen:
   - Nada se borra de verdad: borrar = deletedAt (así no "resucita" al sincronizar).
   - Fusión por campo: cada campo de un elemento lleva su hora de cambio en ft{campo:ms}
     y gana la más reciente. Si cambias el título en el celular y la hora en la PC, quedan las dos.
   - done{fecha: ms}: positivo = marcado en ese momento, negativo = desmarcado. Gana el |ms| mayor.
   - overrides{fecha:{...}}: cambios de un solo día de una rutina; gana el de updatedAt mayor.
   - Día de semana: 0 = domingo (como JS y Kotlin).
   - Todo campo de los formatos viejos que no tiene equivalente se guarda en x{} (no se pierde). */
(function (raiz) {
'use strict';

var SCHEMA = 2;
var ESPECIALES = { id: 1, ft: 1, updatedAt: 1, done: 1, overrides: 1 };

function ahora() { return Date.now(); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function copia(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
function igual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function pad(n) { return String(n).padStart(2, '0'); }
function ds(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function pd(s) { var p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
/* Pone la hora t a todos los campos que aún no la tienen (al crear o migrar). */
function sellar(o, t) {
  o.ft = o.ft || {};
  Object.keys(o).forEach(function (k) { if (!ESPECIALES[k] && !o.ft[k]) o.ft[k] = t; });
  return o;
}
function vivo(o) { return !!o && !o.deletedAt; }
function vivos(l) { return (l || []).filter(vivo); }

/* Hora de creación escondida en los id de uid() (base36 de Date.now + 4 letras). */
function horaDeId(id) {
  var s = String(id || '').replace(/^c/, '');
  var n = parseInt(s.slice(0, -4), 36);
  if (n > 1.5e12 && n < 4e12) return n;               // id de Agendapp
  var m = /^c(\d{13})/.exec(String(id || ''));          // id del planificador: 'c' + Date.now()
  return m ? +m[1] : 0;
}

function nuevo() {
  return { schema: SCHEMA, items: [], chats: [sellar({ id: 'general', name: 'General', emoji: '💬', color: '#2bb5a0', createdAt: 0, updatedAt: 1 }, 1)],
    notes: [], dayNotes: {}, extra: {} };
}

/* ---------------- edición (siempre por aquí, para que quede la hora de cada cambio) ---------------- */

/* Guarda obj en la lista: si ya existe, marca con t solo los campos que cambiaron. */
function poner(lista, obj, t) {
  t = t || ahora();
  var o = copia(obj);
  var i = lista.findIndex(function (x) { return x.id === o.id; });
  var viejo = i >= 0 ? lista[i] : null;
  o.ft = Object.assign({}, viejo && viejo.ft, o.ft);
  var claves = {};
  Object.keys(o).concat(viejo ? Object.keys(viejo) : []).forEach(function (k) { claves[k] = 1; });
  var cambio = !viejo;
  Object.keys(claves).forEach(function (k) {
    if (ESPECIALES[k]) return;
    if (!viejo || !igual(viejo[k], o[k])) { o.ft[k] = t; cambio = true; }
  });
  if (!o.createdAt) o.createdAt = (viejo && viejo.createdAt) || horaDeId(o.id) || t;
  if (viejo) { o.done = fusionDone(viejo.done, o.done); o.overrides = fusionOverrides(viejo.overrides, o.overrides); }
  o.updatedAt = cambio ? t : (viejo.updatedAt || t);
  if (i >= 0) lista[i] = o; else lista.push(o);
  return o;
}
function borrar(lista, id, t) {
  t = t || ahora();
  var o = lista.find(function (x) { return x.id === id; });
  if (!o) return null;
  o.deletedAt = t; o.ft = o.ft || {}; o.ft.deletedAt = t; o.updatedAt = t;
  return o;
}
function restaurar(lista, id, t) {
  t = t || ahora();
  var o = lista.find(function (x) { return x.id === id; });
  if (!o) return null;
  o.deletedAt = null; o.ft = o.ft || {}; o.ft.deletedAt = t; o.updatedAt = t;
  return o;
}
function marcar(item, fecha, on, t) {
  t = t || ahora();
  item.done = item.done || {};
  item.done[fecha] = on ? t : -t;
}
/* Cambio de un solo día de una rutina (cambios = {title, time, ...} o {deleted:true}). */
function cambiarDia(item, fecha, cambios, t) {
  t = t || ahora();
  item.overrides = item.overrides || {};
  item.overrides[fecha] = Object.assign({}, item.overrides[fecha], cambios, { updatedAt: t });
}
function ponerNotaDia(doc, fecha, html, t) {
  doc.dayNotes = doc.dayNotes || {};
  doc.dayNotes[fecha] = { html: html, updatedAt: t || ahora() };
}

/* ---------------- ocurrencias ---------------- */

function ocurre(e, s) {
  if (!vivo(e) || !e.date || s < e.date) return false;
  if (e.until && s > e.until) return false;
  var d = pd(s), b = pd(e.date);
  switch (e.rep || 'none') {
    case 'none': return s === e.date;
    case 'daily': return true;
    case 'weekly': return (e.days && e.days.length ? e.days : [b.getDay()]).indexOf(d.getDay()) > -1;
    case 'dates': return (e.dates || []).indexOf(s) > -1;
    case 'monthly': return d.getDate() === b.getDate();
    case 'yearly': return d.getDate() === b.getDate() && d.getMonth() === b.getMonth();
  }
  return false;
}
function vDone(v) { return v === true ? 1 : (typeof v === 'number' ? v : 0); }
function hecho(e, s) {
  var v = e.done ? e.done[s] : undefined;
  if (v !== undefined && v !== null) return vDone(v) > 0;
  return vDone(e.doneAll) > 0;
}
/* La ocurrencia del día s ya con su cambio de ese día aplicado (null si ese día se eliminó). */
function ocurrencia(e, s) {
  if (!ocurre(e, s)) return null;
  var ov = e.overrides && e.overrides[s];
  if (ov && ov.deleted) return null;
  var r = Object.assign({}, e);
  if (ov) Object.keys(ov).forEach(function (k) { if (k !== 'updatedAt' && k !== 'x') r[k] = ov[k]; });
  r.fechaOc = s;
  return r;
}
function itemsEn(doc, s) {
  var out = [];
  (doc.items || []).forEach(function (e) { var o = ocurrencia(e, s); if (o) out.push(o); });
  return out.sort(function (a, b) { return (a.time || '').localeCompare(b.time || ''); });
}

/* ---------------- fusión ---------------- */

function absMax(a, b) {
  var x = vDone(a), y = vDone(b);
  if (Math.abs(x) !== Math.abs(y)) return Math.abs(x) > Math.abs(y) ? x : y;
  return Math.max(x, y);
}
function fusionDone(a, b) {
  if (!a && !b) return undefined;
  var r = {};
  [a || {}, b || {}].forEach(function (m) { Object.keys(m).forEach(function (k) { r[k] = k in r ? absMax(r[k], m[k]) : vDone(m[k]); }); });
  return r;
}
function ganaPorHora(a, b, ta, tb) {
  if (ta !== tb) return ta > tb ? a : b;
  return String(JSON.stringify(a)) >= String(JSON.stringify(b)) ? a : b;    // empate: siempre el mismo, en cualquier orden
}
function fusionOverrides(a, b) {
  if (!a && !b) return undefined;
  var r = {};
  [a || {}, b || {}].forEach(function (m) {
    Object.keys(m).forEach(function (k) { r[k] = k in r ? ganaPorHora(r[k], m[k], r[k].updatedAt || 0, m[k].updatedAt || 0) : m[k]; });
  });
  return copia(r);
}
function fusionObj(a, b) {
  var r = { id: a.id, ft: {} };
  var claves = {};
  Object.keys(a).concat(Object.keys(b)).forEach(function (k) { claves[k] = 1; });
  Object.keys(claves).forEach(function (k) {
    if (ESPECIALES[k]) return;
    var ta = (a.ft && a.ft[k]) || 0, tb = (b.ft && b.ft[k]) || 0;
    var v;
    if (!(k in a) && !ta) v = b[k];                   // nunca lo tuvo: no es un borrado
    else if (!(k in b) && !tb) v = a[k];
    else v = ganaPorHora(a[k], b[k], ta, tb);         // si el más reciente lo quitó, queda quitado
    if (v !== undefined) r[k] = copia(v);
    var t = Math.max((a.ft && a.ft[k]) || 0, (b.ft && b.ft[k]) || 0);
    if (t) r.ft[k] = t;
  });
  r.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  var d = fusionDone(a.done, b.done); if (d) r.done = d;
  var o = fusionOverrides(a.overrides, b.overrides); if (o) r.overrides = o;
  return r;
}
function fusionLista(a, b) {
  var m = {};
  (a || []).forEach(function (x) { m[x.id] = copia(x); });
  (b || []).forEach(function (x) { m[x.id] = m[x.id] ? fusionObj(m[x.id], x) : copia(x); });
  return Object.keys(m).map(function (k) { return m[k]; });
}
function porCreacion(campo) {
  return function (x, y) { var a = x[campo] || 0, b = y[campo] || 0; return a !== b ? a - b : (x.id < y.id ? -1 : x.id > y.id ? 1 : 0); };
}
/* fusionar(a, b) === fusionar(b, a) en contenido. Lo que no es de datos (settings) se queda el de a. */
function fusionar(a, b) {
  a = a || nuevo(); b = b || nuevo();
  var r = {};
  Object.keys(a).forEach(function (k) { if (['schema', 'items', 'chats', 'notes', 'dayNotes', 'extra'].indexOf(k) < 0) r[k] = a[k]; });
  r.schema = SCHEMA;
  r.items = fusionLista(a.items, b.items).sort(porCreacion('createdAt'));
  r.chats = fusionLista(a.chats, b.chats).sort(porCreacion('createdAt'));
  r.notes = fusionLista(a.notes, b.notes).sort(porCreacion('ts'));
  r.dayNotes = {};
  [a.dayNotes || {}, b.dayNotes || {}].forEach(function (m) {
    Object.keys(m).forEach(function (k) { r.dayNotes[k] = k in r.dayNotes ? ganaPorHora(r.dayNotes[k], m[k], r.dayNotes[k].updatedAt || 0, m[k].updatedAt || 0) : m[k]; });
  });
  r.dayNotes = copia(r.dayNotes);
  /* extra: si los dos tienen el valor con hora {t}, gana el más reciente; si no, el de a. */
  r.extra = {};
  var ea = a.extra || {}, eb = b.extra || {};
  Object.keys(ea).concat(Object.keys(eb)).forEach(function (k) {
    var x = ea[k], y = eb[k];
    if (!(k in ea)) r.extra[k] = copia(y);
    else if (!(k in eb)) r.extra[k] = copia(x);
    else if (x && y && typeof x.t === 'number' && typeof y.t === 'number') r.extra[k] = copia(ganaPorHora(x, y, x.t, y.t));
    else r.extra[k] = copia(x);
  });
  return r;
}
/* Solo los datos que se sincronizan (sin settings ni nada local). */
function datos(doc) { return { schema: SCHEMA, items: doc.items, chats: doc.chats, notes: doc.notes, dayNotes: doc.dayNotes, extra: doc.extra || {} }; }

/* ---------------- migración: Agendapp v1 ---------------- */

function desdeAgendaV1(d, t0) {
  t0 = t0 || ahora();
  var doc = nuevo();
  doc.chats = [];
  (d.chats && d.chats.length ? d.chats : nuevo().chats).forEach(function (c) {
    var o = copia(c); o.createdAt = c.id === 'general' ? 0 : (horaDeId(c.id) || t0); o.updatedAt = t0; o.ft = {};
    doc.chats.push(sellar(o, t0));
  });
  (d.events || []).forEach(function (e) {
    var o = copia(e);
    var dn = {}; Object.keys(e.done || {}).forEach(function (k) { if (e.done[k]) dn[k] = t0; });
    o.done = dn;
    o.createdAt = horaDeId(e.id) || t0; o.updatedAt = t0; o.ft = {}; o.src = 'agenda';
    doc.items.push(sellar(o, t0));
  });
  (d.notes || []).forEach(function (n) {
    var o = copia(n); o.chat = o.chat || 'general'; o.updatedAt = n.ts || t0; o.ft = {};
    doc.notes.push(sellar(o, o.updatedAt));
  });
  Object.keys(d).forEach(function (k) {
    if (['version', 'events', 'notes', 'chats', 'settings'].indexOf(k) < 0) doc.extra['agenda_' + k] = copia(d[k]);
  });
  return doc;
}
function aAgendaV1(doc) {
  var ev = vivos(doc.items).filter(function (e) { return e.src === 'agenda' || e.date; }).map(function (e) {
    var o = copia(e);
    ['ft', 'updatedAt', 'createdAt', 'deletedAt', 'src'].forEach(function (k) { delete o[k]; });
    var dn = {}; Object.keys(e.done || {}).forEach(function (k) { if (vDone(e.done[k]) > 0) dn[k] = true; });
    o.done = dn;
    if (o.overrides && !Object.keys(o.overrides).length) delete o.overrides;
    return o;
  });
  var limpia = function (o) { o = copia(o); ['ft', 'updatedAt', 'createdAt', 'deletedAt'].forEach(function (k) { delete o[k]; }); return o; };
  return { version: 1, events: ev, notes: vivos(doc.notes).map(limpia), chats: vivos(doc.chats).map(limpia) };
}

/* ---------------- migración: Planificador (versiones 1, 2 y 3) ---------------- */

var CFG_PLAN = ['version', 'sonido', 'tema', 'acento', 'despierto', 'ultimoExport', 'notifActivas', 'notifPedida', 'layout'];
var MAPA_PLAN = { titulo: 'title', fecha: 'date', hora: 'time', dur: 'dur', cat: 'cat', nota: 'notes', aviso: 'remind' };
var MAPA_INV = {}; Object.keys(MAPA_PLAN).forEach(function (k) { MAPA_INV[MAPA_PLAN[k]] = k; });
var lunADom = function (d) { return (d + 1) % 7; };   // planificador 0=lun → esquema 0=dom
var domALun = function (d) { return (d + 6) % 7; };

function desdePlanificador(p, t0) {
  t0 = t0 || ahora();
  var doc = nuevo(), cfg = {};
  CFG_PLAN.forEach(function (k) { if (k in p) cfg[k] = copia(p[k]); });
  var porId = {};
  (p.citas || []).forEach(function (c) {
    var o = { id: c.id, title: '', emoji: '', color: '', date: '', time: '', rep: 'none', days: [], remind: -1, insist: false, nag: 5, notes: '',
      done: {}, createdAt: horaDeId(c.id) || t0, updatedAt: t0, ft: {}, src: 'plan' };
    var x = {};
    Object.keys(c).forEach(function (k) {
      if (MAPA_PLAN[k]) o[MAPA_PLAN[k]] = k === 'dur' ? Number(c[k]) : copia(c[k]);
      else if (k === 'repite' || k === 'hecha' || k === 'id') { /* abajo */ }
      else x[k] = copia(c[k]);
    });
    if (o.title == null) o.title = '';
    if (c.repite) {
      o.rep = 'weekly'; o.days = (c.repite.dias || []).map(lunADom); o.until = c.repite.hasta || '';
      if (c.hecha) o.doneAll = t0;
    } else if (c.hecha) o.done[c.fecha] = t0;
    if ('hecha' in c && !c.hecha) x._hecha = false;          // para devolverlo igual al exportar
    if (!('repite' in c)) x._sinRepite = true;
    if (Object.keys(x).length) o.x = x;
    porId[o.id] = o; doc.items.push(sellar(o, t0));
  });
  var huerfanas = {};
  Object.keys(p.excepciones || {}).forEach(function (key) {
    var ex = p.excepciones[key], cut = key.lastIndexOf('__');
    var id = key.slice(0, cut), f = key.slice(cut + 2), it = porId[id];
    if (!it || cut < 0) { huerfanas[key] = copia(ex); return; }
    var ov = { updatedAt: t0 }, x = {};
    Object.keys(ex).forEach(function (k) {
      if (MAPA_PLAN[k]) ov[MAPA_PLAN[k]] = k === 'dur' ? Number(ex[k]) : copia(ex[k]);
      else if (k === 'eliminada') ov.deleted = !!ex[k];
      else if (k === 'hecha') { /* abajo */ }
      else x[k] = copia(ex[k]);
    });
    if ('hecha' in ex) it.done[f] = ex.hecha ? t0 : -t0;
    if (Object.keys(x).length) ov.x = x;
    if ('eliminada' in ex && ex.eliminada !== true) { ov.x = ov.x || {}; ov.x._eliminada = copia(ex.eliminada); }
    it.overrides = it.overrides || {};
    it.overrides[f] = ov;
  });
  if (Object.keys(huerfanas).length) doc.extra.plan_excepcionesHuerfanas = huerfanas;
  var faltan = ['citas', 'excepciones', 'notas'].filter(function (k) { return !(k in p); });
  if (faltan.length) doc.extra.plan__faltan = faltan;
  Object.keys(p.notas || {}).forEach(function (f) { doc.dayNotes[f] = { html: p.notas[f], updatedAt: t0 }; });
  Object.keys(p).forEach(function (k) {
    if (['citas', 'excepciones', 'notas'].indexOf(k) < 0 && CFG_PLAN.indexOf(k) < 0) doc.extra['plan_' + k] = copia(p[k]);
  });
  return { doc: doc, cfg: cfg };
}

/* Devuelve el formato del planificador v3 (para exportar y para la prueba de "nada se pierde"). */
function aPlanificador(doc, cfg) {
  var p = Object.assign({}, copia(cfg || {}));
  p.citas = []; p.excepciones = {}; p.notas = {};
  vivos(doc.items).filter(function (e) { return e.date; }).forEach(function (e) {
    var x = e.x || {}, c = { id: e.id };
    Object.keys(MAPA_PLAN).forEach(function (k) {
      var v = e[MAPA_PLAN[k]];
      if (v === undefined) return;
      c[k] = k === 'dur' ? String(v) : copia(v);
    });
    if (!c.hora) c.hora = '09:00';
    Object.keys(x).forEach(function (k) { if (k[0] !== '_') c[k] = copia(x[k]); });
    var serie = e.rep && e.rep !== 'none';
    if (serie) c.repite = { dias: (e.rep === 'weekly' ? (e.days && e.days.length ? e.days : [pd(e.date).getDay()]) : e.rep === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : [pd(e.date).getDay()]).map(domALun), hasta: e.until || null };
    else if (!x._sinRepite) c.repite = null;
    var h = serie ? vDone(e.doneAll) > 0 : hecho(e, e.date);
    if (h || x._hecha === false || !serie) c.hecha = h;
    p.citas.push(c);
    var fechas = {};
    Object.keys(e.overrides || {}).forEach(function (f) { fechas[f] = 1; });
    if (serie) Object.keys(e.done || {}).forEach(function (f) { fechas[f] = 1; });
    Object.keys(fechas).forEach(function (f) {
      var ov = (e.overrides || {})[f], ex = {};
      if (ov) {
        Object.keys(ov).forEach(function (k) {
          if (MAPA_INV[k]) ex[MAPA_INV[k]] = k === 'dur' ? String(ov[k]) : copia(ov[k]);
          else if (k === 'deleted') { if (ov.deleted) ex.eliminada = true; }
        });
        Object.keys(ov.x || {}).forEach(function (k) { if (k === '_eliminada') ex.eliminada = copia(ov.x[k]); else ex[k] = copia(ov.x[k]); });
      }
      if (e.done && e.done[f] !== undefined) ex.hecha = vDone(e.done[f]) > 0;
      p.excepciones[e.id + '__' + f] = ex;
    });
  });
  Object.assign(p.excepciones, copia((doc.extra || {}).plan_excepcionesHuerfanas || {}));
  Object.keys(doc.dayNotes || {}).forEach(function (f) { p.notas[f] = doc.dayNotes[f].html; });
  Object.keys(doc.extra || {}).forEach(function (k) { if (k.indexOf('plan_') === 0 && k !== 'plan_excepcionesHuerfanas' && k !== 'plan__faltan') p[k.slice(5)] = copia(doc.extra[k]); });
  ((doc.extra || {}).plan__faltan || []).forEach(function (k) { var v = p[k]; if (!v || !Object.keys(v).length) delete p[k]; });
  return p;
}

/* ---------------- importar cualquier respaldo ---------------- */
/* Devuelve {tipo, doc, cfg, media}. Lanza error si no reconoce el archivo. */
function importar(j, t0) {
  if (!j || typeof j !== 'object') throw new Error('No es un respaldo');
  if (j.schema === SCHEMA) return { tipo: 'schema2', doc: j };
  if (j.app === 'agenda-geobiol' && j.data) {
    var r = importar(j.data, t0); r.media = j.media || {}; r.tipo = 'agenda-' + r.tipo; return r;
  }
  if (Array.isArray(j.events)) return { tipo: 'agenda-v1', doc: desdeAgendaV1(j, t0), settings: j.settings };
  if (Array.isArray(j.citas)) { var p = desdePlanificador(j, t0); return { tipo: 'planificador', doc: p.doc, cfg: p.cfg }; }
  throw new Error('Formato de respaldo desconocido');
}

/* ---------------- RMP (Resumen Matutino Pendientes) ----------------
   Los pendientes del RMP son las notas del chat "rmp". El Doc de Google es un espejo con el mismo formato
   de siempre (título, párrafo, lista numerada "Tema: texto") que lee el resumen de las 5:58.
   Si editas el Doc a mano, rmpSincronizar importa tus cambios antes de reescribirlo. */
var RMP_CHAT = 'rmp';
var RMP_TITULO = 'Pendientes';
var RMP_INTRO = 'Lista que lee el Resumen matutino cada día de lunes a viernes. Un pendiente por línea numerada, con su tema al inicio. Para quitar uno, bórralo.';
function asegurarRMP(doc) {
  doc.chats = doc.chats || [];
  if (!doc.chats.some(function (c) { return c.id === RMP_CHAT; }))
    doc.chats.push(sellar({ id: RMP_CHAT, name: 'RMP · pendientes', emoji: '📋', color: '#B8860B', createdAt: 1, updatedAt: 1 }, 1));
  return doc;
}
function rmpLimpio(t) { return String(t || '').replace(/\s+/g, ' ').replace(/^\d+\s*[.)]\s*/, '').trim(); }
function rmpVivas(doc) {
  return vivos(doc.notes).filter(function (n) { return n.chat === RMP_CHAT && !(vDone(n.hecho) > 0) && rmpLimpio(n.text); })
    .sort(porCreacion('ts'));
}
function escH(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/* ---------------- Formato tipo WhatsApp ----------------
   *negrita*  _cursiva_  ~tachado~ (combinables) y viñetas: una línea que empieza con "* ", "- " o "• " se ve con "•".
   El texto se guarda tal cual lo escribes; el formato es solo al mostrarlo. */
var WA = [['\\*', 'b'], ['_', 'i'], ['~', 's']];
function waRe(m) { return new RegExp('(^|[\\s(¡¿"\'«>])' + m + '(?=\\S)([^\\n]*?\\S)' + m + '(?=$|[\\s.,;:!?)"\'»<])', 'gm'); }
/* Enlaces: se muestran como <a>; la puntuación final no es parte del enlace. */
var URL_RE = /(\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+)/gi;
function limpiarUrl(u) { return u.replace(/[.,;:!?)\]}»"']+$/, ''); }
function hrefDe(u) { return /^www\./i.test(u) ? 'https://' + u : u; }
function primerEnlace(t) { var m = String(t || '').match(URL_RE); return m ? hrefDe(limpiarUrl(m[0])) : null; }
function formatoWA(s) {   // s ya escapado y sin enlaces
  s = s.replace(/(^|[\s(¡¿"'«>])\*\*(?=\S)([^\n]*?\S)\*\*(?=$|[\s.,;:!?)"'»<])/gm, '$1<b>$2</b>');   // **negrita** (Markdown)
  WA.forEach(function (p) { s = s.replace(waRe(p[0]), '$1<' + p[1] + '>$2</' + p[1] + '>'); });
  return s;
}
function waHtml(t) {
  // Viñetas: "* ", "- " o "• " al inicio de línea (con o sin espacios antes) se ven como "• ".
  var txt = String(t || '').replace(/^[ \t]*[*\-•](?:[ \t]+|$)/gm, '• ');
  var out = '', last = 0, m;
  URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(txt))) {
    var u = limpiarUrl(m[0]);
    out += formatoWA(escH(txt.slice(last, m.index)));
    out += '<a href="' + escH(hrefDe(u)).replace(/"/g, '&quot;') + '" target="_blank" rel="noopener">' + escH(u) + '</a>';
    last = m.index + u.length; URL_RE.lastIndex = last;
  }
  return out + formatoWA(escH(txt.slice(last)));
}
function waPlano(t) {
  var s = String(t || '').replace(/(^|[\s(¡¿"'«>])\*\*(?=\S)([^\n]*?\S)\*\*(?=$|[\s.,;:!?)"'»<])/gm, '$1$2');
  WA.forEach(function (p) { s = s.replace(waRe(p[0]), '$1$2'); });
  return s;
}
/* Al dar Enter en una lista ("1. algo" o "* algo"), la línea nueva sigue la lista; Enter en una línea de lista vacía la termina.
   Llamar en el evento input del textarea. Devuelve true si cambió el texto. */
function continuarLista(ta) {
  var v = ta.value, c = ta.selectionStart;
  if (c < 1 || v[c - 1] !== '\n' || ta.selectionEnd !== c) return false;
  var ini = v.lastIndexOf('\n', c - 2) + 1, linea = v.slice(ini, c - 1), m, sig = null;
  // Tolerante: el teclado del celular a veces quita el espacio final o agrega uno al inicio.
  if ((m = /^\s*(\d+)([.)])(?:\s+(.*))?$/.exec(linea))) sig = { vacia: !(m[3] || '').trim(), txt: (+m[1] + 1) + m[2] + ' ' };
  else if ((m = /^\s*([*\-•])(?:\s+(.*))?$/.exec(linea))) sig = { vacia: !(m[2] || '').trim(), txt: m[1] + ' ' };
  if (!sig) return false;
  if (sig.vacia) { ta.value = v.slice(0, ini) + v.slice(c); ta.selectionStart = ta.selectionEnd = ini; }
  else { ta.value = v.slice(0, c) + sig.txt + v.slice(c); ta.selectionStart = ta.selectionEnd = c + sig.txt.length; }
  return true;
}

function rmpPlano(t) { return rmpLimpio(waPlano(t)); }
function rmpAHtml(lineas) {
  var li = lineas.map(function (t) {
    var m = /^([^:]{1,80}):\s*([\s\S]*)$/.exec(t);
    return '<li>' + (m ? '<b>' + waHtml(m[1]) + ':</b> ' + waHtml(m[2]) : waHtml(t)) + '</li>';
  }).join('');
  return '<html><head><meta charset="utf-8"></head><body><h1>' + RMP_TITULO + '</h1><p>' + escH(RMP_INTRO) + '</p><ol>' + li + '</ol></body></html>';
}
var ENT = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', iexcl: '¡', iquest: '¿', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', deg: '°', times: '×', middot: '·', bull: '•', euro: '€', ordm: 'º', ordf: 'ª', apos: "'" };
function desEnt(s) {
  s = s.replace(/&([A-Za-z]+);/g, function (m, n) { return n in ENT ? ENT[n] : m; });
  return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCodePoint(+n); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCodePoint(parseInt(n, 16)); })
    .replace(/&amp;/g, '&');
}
/* Líneas del Doc (exportado como HTML). Si no hay lista, toma los párrafos que empiezan con "N.". */
function rmpDesdeHtml(html) {
  var out = [], m, re = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  var txt = function (x) { return rmpLimpio(desEnt(x.replace(/<[^>]+>/g, ''))); };
  while ((m = re.exec(html))) { var t = txt(m[1]); if (t) out.push(t); }
  if (!out.length) {
    re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    while ((m = re.exec(html))) { var raw = desEnt(m[1].replace(/<[^>]+>/g, '')).trim(); if (/^\d+\s*[.)]\s/.test(raw)) out.push(rmpLimpio(raw)); }
  }
  return out;
}
/* io = {exportar: async () => html del Doc, escribir: async html => void}. Cambia doc y devuelve el resumen. */
async function rmpSincronizar(doc, io, t) {
  t = t || ahora();
  asegurarRMP(doc);
  var r = { importadas: 0, cambiadas: 0, hechas: 0, escrito: false };
  var enDoc = rmpDesdeHtml(await io.exportar());
  var visto = (doc.extra && doc.extra.rmpVisto && doc.extra.rmpVisto.lineas) || null;
  var deTexto = function (l) { return rmpVivas(doc).filter(function (n) { return rmpPlano(n.text) === l; })[0]; };
  var nueva = function (l, i) { poner(doc.notes, { id: uid() + i, chat: RMP_CHAT, ts: t + i, text: l, media: [], emoji: '', color: '' }, t); r.importadas++; };
  if (!visto) {
    enDoc.forEach(function (l, i) { if (!deTexto(l)) nueva(l, i); });
  } else if (!igual(visto, enDoc)) {
    var quitadas = visto.filter(function (l) { return enDoc.indexOf(l) < 0; });
    var agregadas = enDoc.filter(function (l) { return visto.indexOf(l) < 0; });
    // Seguro: si desaparece de golpe más de la mitad (Doc vaciado o con otro formato), no marco nada como hecho.
    if (quitadas.length > 3 && quitadas.length > visto.length / 2)
      throw new Error('En el Doc RMP desaparecieron ' + quitadas.length + ' pendientes de golpe; no los marqué como hechos. Revisa el Doc.');
    agregadas.slice().forEach(function (l) {             // texto cambiado en la misma posición
      var antes = visto[enDoc.indexOf(l)], qi = quitadas.indexOf(antes), n = antes !== undefined && qi > -1 ? deTexto(antes) : null;
      if (n) { poner(doc.notes, Object.assign({}, n, { text: l }), t); r.cambiadas++; quitadas.splice(qi, 1); agregadas.splice(agregadas.indexOf(l), 1); }
    });
    quitadas.forEach(function (l) { var n = deTexto(l); if (n) { poner(doc.notes, Object.assign({}, n, { hecho: t }), t); r.hechas++; } });
    agregadas.forEach(function (l, i) { if (!deTexto(l)) nueva(l, i); });
  }
  var vivas = rmpVivas(doc);
  var deseado = vivas.map(function (n) { return rmpPlano(n.text); });   // se compara sin * _ ~; el Doc recibe el formato real
  if (!igual(deseado, enDoc)) { await io.escribir(rmpAHtml(vivas.map(function (n) { return rmpLimpio(n.text); }))); r.escrito = true; }
  doc.extra = doc.extra || {};
  doc.extra.rmpVisto = { lineas: deseado, t: t };
  return r;
}

var N = {
  SCHEMA: SCHEMA, uid: uid, ahora: ahora, copia: copia, ds: ds, pd: pd, vivo: vivo, vivos: vivos, horaDeId: horaDeId,
  nuevo: nuevo, sellar: sellar, poner: poner, borrar: borrar, restaurar: restaurar, marcar: marcar, cambiarDia: cambiarDia, ponerNotaDia: ponerNotaDia,
  ocurre: ocurre, ocurrencia: ocurrencia, itemsEn: itemsEn, hecho: hecho,
  fusionar: fusionar, datos: datos,
  desdeAgendaV1: desdeAgendaV1, aAgendaV1: aAgendaV1, desdePlanificador: desdePlanificador, aPlanificador: aPlanificador,
  importar: importar, lunADom: lunADom, domALun: domALun,
  RMP_CHAT: RMP_CHAT, asegurarRMP: asegurarRMP, rmpVivas: rmpVivas, rmpLimpio: rmpLimpio, rmpAHtml: rmpAHtml, rmpDesdeHtml: rmpDesdeHtml, rmpSincronizar: rmpSincronizar,
  waHtml: waHtml, waPlano: waPlano, continuarLista: continuarLista, primerEnlace: primerEnlace
};
if (typeof module !== 'undefined' && module.exports) module.exports = N; else raiz.Nucleo = N;
})(typeof window !== 'undefined' ? window : this);
