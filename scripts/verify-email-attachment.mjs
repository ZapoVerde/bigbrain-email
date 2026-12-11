// Proves the Email package's attachment path: a Gmail attachment is downloaded, routed through the
// same extractor the chat upload path uses, and optionally saved as a Documents Markdown record.
//
// No network and no real Gmail: the fake client returns a hand-built PDF with a real xref table,
// which is the same fixture shape orchestrator/scripts/verify-attachments.mjs uses. The saving half
// runs against a real temp git repo, because the bridge is a filesystem/git/Postgres write primitive
// and a fake would prove nothing about the file it actually leaves behind.
//
// Run: node scripts/verify-email-attachment.mjs   (after `npm run build`)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGetEmailAttachmentTool } from '../dist/getEmailAttachmentTool.js';
import { registerTools } from '../dist/index.js';

function assert(cond, message) {
  if (!cond) {
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  } else {
    console.log(`ok: ${message}`);
  }
}

async function rejects(fn, includes) {
  try {
    await fn();
    return false;
  } catch (err) {
    return err instanceof Error && err.message.includes(includes);
  }
}

// A minimal single-page PDF with a real xref table, byte offsets computed as the file is assembled.
// Real enough for pdf.js to parse without its xref-recovery fallback.
function buildMinimalTextPdf(text) {
  const mediaBoxWidth = Math.max(300, text.length * 11 + 40);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 ${mediaBoxWidth} 300] /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const streamContent = text ? `BT /F1 18 Tf 20 250 Td (${text}) Tj ET` : 'BT ET';
  objects.push(`<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream`);

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

const USER = '33333333-3333-3333-3333-333333333333';
const POLICY_TEXT = 'Insurance policy POL-12345 renews 2027-03-01 premium 1234.56 AUD';
const pdfBytes = buildMinimalTextPdf(POLICY_TEXT);

const attachments = [
  { filename: 'policy.pdf', mimeType: 'application/pdf', size: pdfBytes.length, attachmentId: 'att-policy' },
  { filename: 'schedule.pdf', mimeType: 'application/pdf', size: 10, attachmentId: 'att-schedule-1' },
  { filename: 'schedule.pdf', mimeType: 'application/pdf', size: 10, attachmentId: 'att-schedule-2' },
  { filename: 'photo.jpg', mimeType: 'image/jpeg', size: 10, attachmentId: 'att-photo' },
  { filename: 'inline.png', mimeType: 'image/png', size: 10 },
  { filename: 'huge.pdf', mimeType: 'application/pdf', size: 21 * 1024 * 1024, attachmentId: 'att-huge' },
];

const message = {
  id: 'msg-1',
  threadId: 'thread-1',
  from: 'Insurer <claims@example.com>',
  to: 'me@example.com',
  subject: 'Your Home Insurance Policy',
  date: '2026-12-01T00:00:00.000Z',
  snippet: 'Attached.',
  labels: [],
  cc: '',
  body: 'Your policy is attached.',
  attachments,
};

const bytesById = {
  'att-policy': pdfBytes,
  'att-schedule-1': pdfBytes,
  'att-schedule-2': pdfBytes,
  'att-photo': Buffer.from('not a pdf'),
};

function fakeClient(overrides = {}) {
  return {
    async getMessage(id) {
      if (id !== message.id) throw new Error(`unknown message ${id}`);
      return message;
    },
    async getAttachment(_messageId, attachmentId) {
      const bytes = bytesById[attachmentId];
      if (!bytes) throw new Error(`unknown attachment ${attachmentId}`);
      return bytes;
    },
    ...overrides,
  };
}

const documentsDir = mkdtempSync(join(tmpdir(), 'dibbler-email-attachment-'));
process.env.DIBBLER_DOCUMENTS_DIR = documentsDir;

const dbCalls = [];
const ctx = {
  userId: USER,
  db: {
    async query(sql, params) {
      dbCalls.push({ sql, params });
      return [{ doc_id: 'doc-email-1' }];
    },
  },
};

const tool = createGetEmailAttachmentTool(async () => fakeClient());

// --- read by attachment id, through the real PDF extractor -----------------------------------
{
  const result = await tool.handler({ message_id: 'msg-1', attachment_id: 'att-policy' }, ctx);
  assert(result.status === 'ok', 'a PDF attachment reads as ok');
  assert(result.markdown.includes('POL-12345'), 'the extracted text reaches the caller');
  assert(result.markdown.includes('2027-03-01'), 'dates survive extraction');
  assert(result.truncated === false, 'a short policy is not truncated');
  assert(result.documentId === undefined, 'reading does not save by default');
}

// --- read by filename, case-insensitively ----------------------------------------------------
{
  const result = await tool.handler({ message_id: 'msg-1', filename: 'Policy.PDF' }, ctx);
  assert(result.status === 'ok' && result.filename === 'policy.pdf', 'filename selection is case-insensitive');
}

// --- an ambiguous filename asks for the id instead of guessing -------------------------------
{
  const ok = await rejects(
    () => tool.handler({ message_id: 'msg-1', filename: 'schedule.pdf' }, ctx),
    'several attachments are named',
  );
  assert(ok, 'two attachments with the same name produce an explicit ambiguity error');
}

// --- a miss lists what is actually there -----------------------------------------------------
{
  const ok = await rejects(
    () => tool.handler({ message_id: 'msg-1', filename: 'nope.pdf' }, ctx),
    'available attachments',
  );
  assert(ok, 'an unknown filename lists the available attachments');
}

// --- inline parts and unsupported types are honest results, not silent empties ---------------
{
  const inline = await tool.handler({ message_id: 'msg-1', filename: 'inline.png' }, ctx);
  assert(inline.status === 'unsupported', 'an inline attachment is unsupported');
  assert(inline.reason.includes('inline'), 'and the reason says why');

  const image = await tool.handler({ message_id: 'msg-1', attachment_id: 'att-photo' }, ctx);
  assert(image.status === 'unsupported', 'an image attachment is unsupported by the file pipeline');
  assert(image.reason.includes('images'), 'and the reason names the limitation');
}

// --- the 20 MB guard fires before the bytes are fetched -------------------------------------
{
  let fetched = false;
  const guarded = createGetEmailAttachmentTool(async () => fakeClient({
    async getAttachment() {
      fetched = true;
      return Buffer.alloc(1);
    },
  }));
  const ok = await rejects(
    () => guarded.handler({ message_id: 'msg-1', attachment_id: 'att-huge' }, ctx),
    'the limit is 20 MB',
  );
  assert(ok, 'an oversized attachment is refused with the limit');
  assert(fetched === false, 'and it is refused before the download');
}

// --- save_as_document writes a deterministic Markdown file and a documents row ---------------
{
  const result = await tool.handler(
    { message_id: 'msg-1', attachment_id: 'att-policy', save_as_document: true },
    ctx,
  );
  assert(result.status === 'ok', 'the saving read still returns the extracted text');
  assert(result.documentId === 'doc-email-1', 'it returns the Documents doc id');
  assert(typeof result.documentPath === 'string' && result.documentPath.startsWith('email-attachments/'), 'and a namespaced path');

  const saved = readFileSync(join(documentsDir, USER, result.documentPath), 'utf8');
  assert(saved.includes(POLICY_TEXT) || saved.includes('POL-12345'), 'the Markdown file holds the policy text');
  assert(saved.includes('Your Home Insurance Policy'), 'and its provenance names the email');

  const log = execFileSync('git', ['log', '--oneline'], { cwd: join(documentsDir, USER), encoding: 'utf8' });
  assert(log.trim().length > 0, 'the file is committed to the member repo');

  const insert = dbCalls.at(-1);
  assert(insert && /insert into public\.documents/.test(insert.sql), 'a documents row is upserted');
  assert(insert.params[1] === `local/${USER}`, 'the row is scoped to the member repo');
  assert(String(insert.params[6]).includes('msg-1'), 'the row carries the Gmail message as its source');
}

// --- no Gmail client is a clear, actionable error --------------------------------------------
{
  const disconnected = createGetEmailAttachmentTool(async () => undefined);
  const ok = await rejects(
    () => disconnected.handler({ message_id: 'msg-1', attachment_id: 'att-policy' }, ctx),
    'Gmail is not connected',
  );
  assert(ok, 'a member without Gmail gets the connect-Gmail message');
}

// --- the package surface: the tool is registered and get_email exposes the id it needs --------
{
  const registered = await registerTools({ userIntegrations: { gmail: async () => fakeClient() } });
  const names = registered.map((tool) => tool.definition.name);
  assert(names.includes('get_email_attachment'), 'the package registers get_email_attachment');

  const getEmail = registered.find((tool) => tool.definition.name === 'get_email');
  const read = await getEmail.handler({ message_id: 'msg-1' }, ctx);
  assert(
    read.attachments.some((attachment) => attachment.attachmentId === 'att-policy'),
    'get_email exposes the attachment id the new tool needs',
  );
}

rmSync(documentsDir, { recursive: true, force: true });
