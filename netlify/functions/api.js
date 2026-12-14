import { getStore } from '@netlify/blobs';

/*
  API de la partida de pareja. Un solo endpoint: POST /api con { action, ... }.
  Sin contraseñas: al crear o unirse, el servidor da un id y un token secreto que el móvil guarda.
  La partida se guarda en Netlify Blobs con su código de 6 letras como clave.
*/
const store = () => getStore({ name: 'parejas', consistency: 'strong' });
const AB = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => AB[b % AB.length]).join('');
const txt = (v, n) => String(v ?? '').trim().slice(0, n);
const num = v => (v !== '' && v != null && Number.isFinite(+v) ? +v : null);
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const pub = p => ({ code: p.code, ciudad: p.ciudad, miembros: p.miembros.map(({ token, ...m }) => m), misiones: p.misiones, pts: p.pts, hist: p.hist || [], premios: p.premios || [], canjes: p.canjes || [] });
const av = v => { const a = String(v ?? ''); return /^a:\d(,\d){4}$/.test(a) || (a.length <= 16000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(a)) ? a : 'a:0,0,0,0,0'; };
const PTS = { rel: 3, prin: 2, sec: 1 };

const DIEZ = 10 * 60 * 1000;
// Pasa al histórico las completadas hace más de 10 minutos (los puntos se conservan).
const archivar = p => {
  p.hist ||= []; p.premios ||= []; p.canjes ||= [];
  let cambio = false; const ahora = Date.now();
  p.misiones = p.misiones.filter(m => {
    if (!m.hecha) return true;
    if (!m.hechaEn) { m.hechaEn = ahora; cambio = true; }
    if (ahora - m.hechaEn < DIEZ) return true;
    p.hist.unshift(m); cambio = true; return false;
  });
  p.hist.length = Math.min(p.hist.length, 300);
  return cambio;
};

export default async req => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  let b; try { b = await req.json(); } catch { return json({ error: 'Datos no válidos' }, 400); }
  const s = store(), act = b.action;

  if (act === 'crear') {
    const nombre = txt(b.nombre, 20), c = b.ciudad || {}, lat = num(c.lat), lng = num(c.lng);
    if (!nombre || lat === null || lng === null) return json({ error: 'Faltan datos' }, 400);
    let code = rnd(6);
    for (let i = 0; i < 5 && await s.get(code); i++) code = rnd(6);
    const yo = { id: rnd(8), nombre, avatar: av(b.avatar), token: rnd(24) };
    const p = { code, ciudad: { n: txt(c.n, 60), lat, lng }, miembros: [yo], misiones: [], pts: { [yo.id]: 0 } };
    await s.setJSON(code, p);
    return json({ yo: { id: yo.id, token: yo.token }, partida: pub(p) });
  }

  const code = txt(b.code, 6).toUpperCase();
  const p = code.length === 6 ? await s.get(code, { type: 'json' }) : null;
  if (!p) return json({ error: 'Código no encontrado' }, 404);

  if (act === 'unir') {
    const nombre = txt(b.nombre, 20);
    if (!nombre) return json({ error: 'Falta tu nombre' }, 400);
    if (p.miembros.length >= 2) return json({ error: 'Esa partida ya está completa' }, 409);
    const yo = { id: rnd(8), nombre, avatar: av(b.avatar), token: rnd(24) };
    p.miembros.push(yo); p.pts[yo.id] = 0;
    await s.setJSON(code, p);
    return json({ yo: { id: yo.id, token: yo.token }, partida: pub(p) });
  }

  const yo = p.miembros.find(m => m.id === b.id && m.token === b.token);
  if (!yo) return json({ error: 'Sin acceso a esta partida' }, 403);

  const cambio = archivar(p);
  if (act === 'estado') { if (cambio) await s.setJSON(code, p); return json({ partida: pub(p) }); }

  if (act === 'avatar') {
    yo.avatar = av(b.avatar);
  } else if (act === 'premio') {
    const titulo = txt(b.titulo, 60), cada = Math.floor(num(b.cada) ?? 0);
    if (!titulo || cada < 1 || cada > 999) return json({ error: 'Pon un premio y cuántos corazones cuesta' }, 400);
    if (p.premios.length >= 20) return json({ error: 'Máximo 20 premios' }, 400);
    p.premios.push({ id: rnd(8), titulo, cada, base: { ...p.pts } });
  } else if (act === 'quitarpremio') {
    p.premios = p.premios.filter(x => x.id !== b.pid);
  } else if (act === 'canjear') {
    const r = p.premios.find(x => x.id === b.pid);
    if (!r) return json({ error: 'Premio no encontrado' }, 404);
    const ganados = Math.floor(Math.max(0, (p.pts[yo.id] || 0) - (r.base[yo.id] || 0)) / r.cada);
    if (ganados <= p.canjes.filter(c => c.premio === r.id && c.por === yo.id).length) return json({ error: 'Aún no te lo has ganado' }, 400);
    p.canjes.unshift({ premio: r.id, titulo: r.titulo, por: yo.id, en: Date.now() });
    p.canjes.length = Math.min(p.canjes.length, 300);
  } else if (act === 'mision') {
    const m = b.mision || {};
    const tipo = PTS[m.tipo] ? m.tipo : null, titulo = txt(m.titulo, 60);
    const lat = num(m.lat), lng = num(m.lng);
    const para = m.para === 'ambos' || m.para === 'cualquiera' || p.miembros.some(x => x.id === m.para) ? m.para : null;
    if (!tipo || !titulo || !para || lat === null || lng === null) return json({ error: 'Faltan datos de la misión' }, 400);
    if (p.misiones.length >= 200) return json({ error: 'Demasiadas misiones, borra alguna' }, 400);
    p.misiones.push({ id: rnd(8), tipo, titulo, desc: txt(m.desc, 300), para, lat, lng, creadaPor: yo.id, hecha: false, por: null });
  } else if (act === 'hecha' || act === 'deshacer' || act === 'borrar') {
    const i = p.misiones.findIndex(x => x.id === b.mid);
    if (i < 0) return json({ error: 'Misión no encontrada' }, 404);
    const m = p.misiones[i];
    if (act === 'hecha' && !m.hecha) { m.hecha = true; m.hechaEn = Date.now(); m.por = yo.id; p.pts[yo.id] = (p.pts[yo.id] || 0) + PTS[m.tipo]; }
    if (act === 'deshacer' && m.hecha) { if (m.por in p.pts) p.pts[m.por] = Math.max(0, p.pts[m.por] - PTS[m.tipo]); m.hecha = false; m.hechaEn = null; m.por = null; }
    if (act === 'borrar') { if (m.hecha && m.por in p.pts) p.pts[m.por] = Math.max(0, p.pts[m.por] - PTS[m.tipo]); p.misiones.splice(i, 1); }
  } else return json({ error: 'Acción no válida' }, 400);

  await s.setJSON(code, p);
  return json({ partida: pub(p) });
};

export const config = { path: '/api' };
