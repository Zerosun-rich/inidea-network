// Every change is written here: who, what, which record, a short detail, from which IP.
import { nowIso } from '../util.js';

export function audit(db, actor, action, entity = '', entityId = '', detail = '') {
  db.prepare('INSERT INTO audit(at,user_id,username,action,entity,entity_id,detail,ip) VALUES (?,?,?,?,?,?,?,?)')
    .run(nowIso(), actor && actor.userId || null, actor && actor.username || (actor && actor.public ? 'หน้าเว็บ' : 'ระบบ'),
      action, entity, String(entityId || ''), typeof detail === 'string' ? detail.slice(0, 2000) : JSON.stringify(detail).slice(0, 2000), actor && actor.ip || '');
}

export function auditList(db, { limit = 200, entity = '', entityId = '' } = {}) {
  const where = [], args = [];
  if (entity) { where.push('entity=?'); args.push(entity); }
  if (entityId) { where.push('entity_id=?'); args.push(entityId); }
  return db.prepare(`SELECT id,at,username,action,entity,entity_id,detail,ip FROM audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`)
    .all(...args, Math.min(Math.max(1, limit | 0), 1000));
}
