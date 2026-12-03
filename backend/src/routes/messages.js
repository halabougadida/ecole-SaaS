const express = require('express');
const { rows, q, one, audit } = require('../db');
const { auth } = require('../auth');
const { wrap, HttpError } = require('../crud');
const { visibleStudentIds, teacherClassIds } = require('../access');
const { notify } = require('../notify');
const { upload, fileRef } = require('./homework');

const r = express.Router();
r.use(auth);

// Qui peut écrire à qui (RBAC de la messagerie)
async function allowedRecipients(req) {
  const { role, id, schoolId } = req.user;
  const admins = `select id, name, role from users where school_id=$1 and role='ADMIN' and deleted_at is null and id <> $2`;
  if (role === 'ADMIN' || role === 'DIRECTOR') return rows(`select id, name, role from users where school_id=$1 and deleted_at is null and id <> $2 order by name`, [schoolId, id]);
  if (role === 'ACCOUNTANT') return rows(`select id, name, role from users where school_id=$1 and deleted_at is null and role='PARENT' union ${admins}`, [schoolId, id]);
  if (role === 'STUDENT') return rows(admins, [schoolId, id]);
  if (role === 'TEACHER') {
    const classes = await teacherClassIds(req);
    return rows(
      `select u.id, u.name, u.role, json_agg(json_build_object('id', s.id, 'name', s.first_name || ' ' || s.last_name)) students
       from students s join users u on u.id = s.parent_id
       where s.school_id=$1 and s.deleted_at is null and u.deleted_at is null and s.class_id = any($2) group by u.id`, [schoolId, classes]);
  }
  // PARENT : enseignants de la classe de leurs enfants + administration
  const kids = await visibleStudentIds(req);
  return rows(
    `select id, name, role from users where school_id=$1 and deleted_at is null and id in (
       select teacher_id from classes where school_id=$1 and id in (select class_id from students where id = any($3)) and teacher_id is not null
       union select teacher_id from teacher_assignments where school_id=$1 and deleted_at is null and class_id in (select class_id from students where id = any($3))
     ) union ${admins}`, [schoolId, id, kids]);
}

async function validateStudent(req, studentId) {
  if (!studentId) return null;
  const st = await req.db('students').get(studentId);
  if (!st) throw new HttpError(400, 'Élève invalide');
  if (req.user.role === 'PARENT' && st.parentId !== req.user.id) throw new HttpError(403, 'Élève non autorisé');
  if (req.user.role === 'TEACHER' && !(await teacherClassIds(req)).includes(st.classId)) throw new HttpError(403, 'Élève non autorisé');
  return st.id;
}

async function setRecipients(req, messageId, ids) {
  const allowed = new Set((await allowedRecipients(req)).map((x) => x.id));
  const uniq = [...new Set(ids || [])];
  if (uniq.some((i) => !allowed.has(i))) throw new HttpError(403, "Vous n'êtes pas autorisé à écrire à l'un des destinataires");
  await q(`delete from message_recipients where message_id=$1 and school_id=$2`, [messageId, req.user.schoolId]);
  for (const uid of uniq) await req.db('message_recipients').insert({ messageId, userId: uid });
  return uniq;
}

async function sendMessage(req, msg) {
  const recips = await rows(`select user_id from message_recipients where message_id=$1 and school_id=$2`, [msg.id, req.user.schoolId]);
  if (!msg.subject?.trim() || !msg.body?.trim()) throw new HttpError(400, 'Objet et message requis');
  if (!recips.length) throw new HttpError(400, 'Au moins un destinataire requis');
  const sent = await one(`update messages set status='SENT', sent_at=now() where id=$1 and school_id=$2 and status='DRAFT' returning *`, [msg.id, req.user.schoolId]);
  if (!sent) throw new HttpError(403, 'Message déjà envoyé');
  await audit(req, 'Message', sent.id, 'SEND', null, { to: recips.map((x) => x.userId), subject: sent.subject });
  await Promise.all(recips.map((x) => notify(req.user.schoolId, x.userId, `Nouveau message de ${req.user.name}`, sent.subject, `/messages/${sent.id}`)));
  return sent;
}

const ownDraft = async (req) => {
  const m = await req.db('messages').get(req.params.id);
  if (!m || m.senderId !== req.user.id) throw new HttpError(404, 'Message introuvable');
  if (m.status === 'SENT') throw new HttpError(403, 'Un message envoyé est immuable : il ne peut être ni modifié ni supprimé');
  return m;
};

r.get('/recipients', wrap(async (req, res) => res.json(await allowedRecipients(req))));

r.get('/box/:box', wrap(async (req, res) => {
  const { schoolId, id } = req.user;
  const sel = `m.id, m.subject, m.status, m.sent_at, m.created_at, m.student_id, su.name sender_name, m.sender_id`;
  const box = req.params.box;
  if (box === 'inbox') {
    return res.json(await rows(
      `select ${sel}, mr.read_at from message_recipients mr join messages m on m.id=mr.message_id join users su on su.id=m.sender_id
       where mr.school_id=$1 and mr.user_id=$2 and mr.hidden_at is null and m.status='SENT' order by m.sent_at desc limit 200`, [schoolId, id]));
  }
  if (box === 'sent' || box === 'drafts') {
    return res.json(await rows(
      `select ${sel}, (select string_agg(u.name, ', ') from message_recipients mr join users u on u.id=mr.user_id where mr.message_id=m.id) recipients
       from messages m join users su on su.id=m.sender_id
       where m.school_id=$1 and m.sender_id=$2 and m.status=$3 order by m.created_at desc limit 200`, [schoolId, id, box === 'sent' ? 'SENT' : 'DRAFT']));
  }
  throw new HttpError(404, 'Boîte inconnue');
}));

// Historique (lecture seule) d'un fil par élève — accès journalisé
r.get('/thread/:studentId', wrap(async (req, res) => {
  const list = await rows(
    `select m.id, m.subject, m.body, m.sent_at, m.sender_id, su.name sender_name
     from messages m join users su on su.id=m.sender_id
     where m.school_id=$1 and m.student_id=$2 and m.status='SENT'
       and (m.sender_id=$3 or exists (select 1 from message_recipients mr where mr.message_id=m.id and mr.user_id=$3))
     order by m.sent_at`, [req.user.schoolId, req.params.studentId, req.user.id]);
  await audit(req, 'Historique', req.params.studentId, 'READ', null, { count: list.length });
  res.json(list);
}));

r.get('/:id', wrap(async (req, res) => {
  const m = await req.db('messages').get(req.params.id);
  if (!m) throw new HttpError(404, 'Message introuvable');
  const mine = await one(`select * from message_recipients where message_id=$1 and user_id=$2 and school_id=$3`, [m.id, req.user.id, req.user.schoolId]);
  const isSender = m.senderId === req.user.id;
  if (!isSender && (!mine || m.status !== 'SENT')) throw new HttpError(404, 'Message introuvable');
  if (mine && !mine.readAt) await q(`update message_recipients set read_at=now() where id=$1 and school_id=$2`, [mine.id, req.user.schoolId]);
  await audit(req, 'Message', m.id, 'READ', null, null);
  const recipients = await rows(`select u.id, u.name, mr.read_at from message_recipients mr join users u on u.id=mr.user_id where mr.message_id=$1`, [m.id]);
  const sender = await one(`select name from users where id=$1`, [m.senderId]);
  res.json({ ...m, senderName: sender?.name, recipients: isSender ? recipients : recipients.map(({ id, name }) => ({ id, name })) });
}));

r.post('/', wrap(async (req, res) => {
  const { subject, body, recipientIds, studentId, send } = req.body;
  const sid = await validateStudent(req, studentId);
  let msg = await req.db('messages').insert({ senderId: req.user.id, subject: subject || '', body: body || '', studentId: sid });
  await setRecipients(req, msg.id, recipientIds);
  if (send) msg = await sendMessage(req, msg);
  res.status(201).json(msg);
}));

r.put('/:id', wrap(async (req, res) => {
  let m = await ownDraft(req);
  const { subject, body, recipientIds, studentId, send } = req.body;
  const sid = studentId !== undefined ? await validateStudent(req, studentId) : m.studentId;
  m = await req.db('messages').update(m.id, { subject: subject ?? m.subject, body: body ?? m.body, studentId: sid });
  if (recipientIds) await setRecipients(req, m.id, recipientIds);
  if (send) m = await sendMessage(req, m);
  res.json(m);
}));

r.post('/:id/send', wrap(async (req, res) => res.json(await sendMessage(req, await ownDraft(req)))));

r.post('/:id/attachments', upload.array('files', 5), wrap(async (req, res) => {
  const m = await ownDraft(req);
  res.json(await req.db('messages').update(m.id, { attachments: [...m.attachments, ...req.files.map((f) => fileRef(req, f))] }));
}));

// Suppression : brouillons uniquement (l'expéditeur ne peut pas retirer un message envoyé)
r.delete('/:id', wrap(async (req, res) => {
  const m = await ownDraft(req);
  await q(`delete from message_recipients where message_id=$1 and school_id=$2`, [m.id, req.user.schoolId]);
  await q(`delete from messages where id=$1 and school_id=$2`, [m.id, req.user.schoolId]);
  res.json({ ok: true });
}));

// Le destinataire masque le message de SA boîte (suppression logique, l'expéditeur garde sa copie)
r.post('/:id/hide', wrap(async (req, res) => {
  const row = await one(`update message_recipients set hidden_at=now() where message_id=$1 and user_id=$2 and school_id=$3 returning id`, [req.params.id, req.user.id, req.user.schoolId]);
  if (!row) throw new HttpError(404, 'Message introuvable');
  res.json({ ok: true });
}));

module.exports = r;
