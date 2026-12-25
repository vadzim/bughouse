import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';

// Web Push: VAPID keys live in DATA_DIR/vapid.json (data, not git); subscriptions are kept by the caller in `subs` (id -> [sub]).
export function initPush(DATA, subs, save, log) {
  const f = path.join(DATA, 'vapid.json');
  let keys;
  try { keys = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {
    keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(f, JSON.stringify(keys));
  }
  webpush.setVapidDetails('https://bughouse.hub.vadzim.info/', keys.publicKey, keys.privateKey);
  const last = new Map(); // user|gid|kind -> ms of the last push
  return {
    publicKey: keys.publicKey,
    add(id, sub) {
      if (!id || !sub?.endpoint) return;
      const a = (subs[id] ||= []).filter(s => s.endpoint !== sub.endpoint); a.push(sub); subs[id] = a.slice(-5); save();
    },
    send(id, gid, kind, body) { // at most 1 push per user per game per 20 s
      const list = subs[id]; if (!list?.length) return;
      const k = id + '|' + gid + '|' + kind, now = Date.now();
      if (now - (last.get(k) || 0) < 20000) return;
      last.set(k, now);
      const payload = JSON.stringify({ title: 'Шведскія шахматы', body, gid });
      for (const s of [...list]) webpush.sendNotification(s, payload, { TTL: 3600 }).catch(e => {
        if (e.statusCode === 404 || e.statusCode === 410) { subs[id] = (subs[id] || []).filter(x => x.endpoint !== s.endpoint); if (!subs[id].length) delete subs[id]; save(); }
        else log({ src: 'push', msg: e.message, code: e.statusCode });
      });
    },
  };
}
