/**
 * @file src/documentsBridge.ts
 * @stamp 2026-12-11
 * @architectural-role IO Wrapper — saves an email attachment's Markdown into the member's Documents repo
 * @description
 * Documents' canonical content is a Markdown file in the member's own git-backed repo, and the
 * package boundary forbids importing the Documents package. This module therefore duplicates the
 * small write primitive at that boundary: one file, one commit, one `documents` row — the same
 * narrow duplicate `plugins-ext/us-expat-tax/src/documentsBridge.ts` already makes for the same
 * reason. It does not chunk, embed or summarize; the converted text is the artifact.
 *
 * The file name is deterministic from the message id and Gmail attachment id, so re-reading the
 * same attachment updates one document instead of littering the repo with duplicates. The PDF
 * itself stays in Gmail; what is kept here is the readable Markdown the agent worked from, and the
 * doc id is what `attach_record_media(provider: 'document')` links to as evidence.
 *
 * @api-declaration
 * writeEmailAttachmentDocument(session, userId, input) — the Documents doc_id, file path and commit
 *
 * @contract
 *   assertions:
 *     purity:          impure (filesystem, git, Postgres)
 *     state_ownership: [per-user write queue]
 *     external_io:     [filesystem, git binary, Postgres]
 */

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import type { DbSession } from '@dibbler/orchestrator/postgres';

const execFileAsync = promisify(execFile);
const queues = new Map<string, Promise<unknown>>();

export interface EmailAttachmentDocumentInput {
  title: string;
  markdown: string;
  messageId: string;
  attachmentId: string;
  attachmentFilename: string;
  subject: string;
  from: string;
}

export interface EmailAttachmentDocument {
  documentId: string;
  filePath: string;
  commitSha: string;
}

function baseDir(): string {
  return resolve(process.env.DIBBLER_DOCUMENTS_DIR ?? '/app/content');
}

function repoDir(userId: string): string {
  return join(baseDir(), userId);
}

function safePath(userId: string, filePath: string): string {
  const root = repoDir(userId);
  const resolved = resolve(root, filePath);
  if (resolved !== root && !resolved.startsWith(root + sep)) {
    throw new Error(`email documents bridge: path ${filePath} escapes the member repo`);
  }
  return resolved;
}

async function git(userId: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd: repoDir(userId) });
  return stdout.trim();
}

async function ensureRepo(userId: string): Promise<void> {
  const dir = repoDir(userId);
  await mkdir(dir, { recursive: true });
  try {
    await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd: dir });
  } catch {
    await execFileAsync('git', ['init'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.name', 'Dibbler'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.email', 'dibbler.localhost'], { cwd: dir });
  }
}

function withQueue<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prior = queues.get(userId) ?? Promise.resolve();
  const next = prior.then(fn, fn);
  queues.set(userId, next.then(() => undefined, () => undefined));
  return next;
}

/** A filesystem-safe slug long enough to be readable in the Documents list, with the message id
 *  and attachment id hashed into the path so two policies called "schedule.pdf" never collide. */
function filePathFor(userId: string, input: EmailAttachmentDocumentInput): string {
  const slug = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'email-attachment';
  const hash = createHash('sha256')
    .update(`${userId}:${input.messageId}:${input.attachmentId}`)
    .digest('hex')
    .slice(0, 12);
  return `email-attachments/${slug}-${hash}.md`;
}

function sourceLine(input: EmailAttachmentDocumentInput): string {
  const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();
  const from = oneLine(input.from) || 'unknown sender';
  const subject = oneLine(input.subject) || '(no subject)';
  return [
    `# ${oneLine(input.title)}`,
    '',
    `*From email "${subject}" (${from}), attachment "${oneLine(input.attachmentFilename)}".*`,
    '',
    '---',
    '',
    '',
  ].join('\n');
}

function summaryFor(input: EmailAttachmentDocumentInput, markdown: string): string {
  const plain = markdown.replace(/\s+/g, ' ').trim();
  const prefix = `Email attachment ${input.attachmentFilename}: `;
  return `${prefix}${plain.slice(0, Math.max(0, 180 - prefix.length))}`.trim();
}

export async function writeEmailAttachmentDocument(
  session: DbSession,
  userId: string,
  input: EmailAttachmentDocumentInput,
): Promise<EmailAttachmentDocument> {
  const filePath = filePathFor(userId, input);
  const abs = safePath(userId, filePath);
  const content = `${sourceLine(input)}${input.markdown}\n`;

  const commitSha = await withQueue(userId, async () => {
    await ensureRepo(userId);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
    await git(userId, ['add', '--', filePath]);
    try {
      await git(userId, ['commit', '-m', `email: ${input.title}`, '--', filePath]);
    } catch (err) {
      const output = [(err as { stdout?: string }).stdout, (err as { stderr?: string }).stderr]
        .filter(Boolean)
        .join('\n');
      if (!output.includes('nothing to commit')) throw err;
    }
    return git(userId, ['rev-parse', 'HEAD']);
  });

  const [row] = await session.query<{ doc_id: string }>(
    `insert into public.documents (
       user_id, repo, file_path, last_synced_sha, summary_short, title, status, source_url
     ) values ($1, $2, $3, $4, $5, $6, 'fresh', $7)
     on conflict (repo, file_path) do update set
       last_synced_sha = excluded.last_synced_sha,
       summary_short = excluded.summary_short,
       title = excluded.title,
       status = 'fresh',
       source_url = excluded.source_url,
       updated_at = now()
     returning doc_id`,
    [
      userId,
      `local/${userId}`,
      filePath,
      commitSha,
      summaryFor(input, input.markdown),
      input.title,
      `https://mail.google.com/mail/u/0/#all/${input.messageId}`,
    ],
  );
  if (!row) throw new Error('email documents bridge: the documents upsert returned no row');
  return { documentId: row.doc_id, filePath, commitSha };
}
