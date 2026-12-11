/**
 * @file src/getEmailAttachmentTool.ts
 * @stamp 2026-12-11
 * @architectural-role IO Wrapper — the get_email_attachment RegisteredTool
 * @description
 * The missing link between the Email package and the file-attachment pipeline: get_email reports
 * attachment names (and now ids), this downloads exactly one of them and runs it through the same
 * `extractAttachmentText` the chat upload path uses — pdf.js for a real PDF text layer, doc-sandbox
 * OCR for a scan, LibreOffice for docx/odt/rtf/doc, and plain text/code decoded directly. Reusing
 * that dispatcher rather than parsing PDFs here keeps one converter for every source, with the same
 * 100k-character context cap and the same honest `unsupported` result.
 *
 * Download is read-only. `save_as_document` is opt-in for the same reason read_url is separate
 * from ingest_url: reading a policy to answer a question should not litter the member's git-backed
 * Documents repo. When asked to keep it, the bridge writes one deterministic Markdown file and row
 * so the text is searchable in the Documents tab and `attach_record_media(provider: 'document')`
 * can link it to an insurance record as evidence. The original PDF stays in Gmail.
 *
 * The caller's own Gmail client is resolved per invocation (`ctx.userId`), so one member's
 * attachment is never reachable from another member's session. The existing `gmail.modify` grant
 * already covers `messages.attachments.get` — no new consent screen.
 *
 * @api-declaration
 * createGetEmailAttachmentTool(gmailForUser) — returns the get_email_attachment RegisteredTool
 *
 * @contract
 *   assertions:
 *     purity:          impure (network IO via the Gmail client, filesystem/git/Postgres when saving)
 *     state_ownership: []
 *     external_io:     [the Gmail API via client, filesystem and git via documentsBridge]
 */

import { log } from '@dibbler/orchestrator/logger';
import { extractAttachmentText } from '@dibbler/orchestrator/attachments';
import type { GmailAttachment, GmailClient, GmailMessage } from '@dibbler/orchestrator/gmail';
import type { RegisteredTool } from '@dibbler/orchestrator/tool-registry';
import { writeEmailAttachmentDocument } from './documentsBridge.js';

const NOT_CONNECTED = 'Gmail is not connected. Open Settings, connect Gmail under the Google section, then try again.';

/** The upload path's own ceiling (orchestrator/src/server/handleUploadAttachment.ts). Gmail allows
 *  attachments up to 25 MB; anything above this is refused before it is parsed. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Gmail can send a part with no filename, or a filename with no extension. Extraction dispatches
 *  on the extension, so fill in the one the MIME type promises. */
const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/rtf': '.rtf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
};

interface GetEmailAttachmentArgs {
  message_id: string;
  attachment_id?: string;
  filename?: string;
  save_as_document?: boolean;
}

function isGetEmailAttachmentArgs(value: unknown): value is GetEmailAttachmentArgs {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.message_id !== 'string' || v.message_id.trim() === '') return false;
  if (v.attachment_id !== undefined && (typeof v.attachment_id !== 'string' || v.attachment_id.trim() === '')) return false;
  if (v.filename !== undefined && (typeof v.filename !== 'string' || v.filename.trim() === '')) return false;
  if (v.save_as_document !== undefined && typeof v.save_as_document !== 'boolean') return false;
  return v.attachment_id !== undefined || v.filename !== undefined;
}

type GmailForUser = (userId: string) => Promise<GmailClient | undefined>;

function describeAvailable(attachments: GmailAttachment[]): string {
  if (attachments.length === 0) return 'this message has no attachments';
  return `available attachments: ${attachments
    .map((a) => `${a.filename}${a.attachmentId ? ` (${a.attachmentId})` : ' (inline)'}`)
    .join(', ')}`;
}

function findAttachment(
  message: GmailMessage,
  args: GetEmailAttachmentArgs,
): GmailAttachment | { error: string } {
  if (args.attachment_id !== undefined) {
    const id = args.attachment_id.trim();
    const match = message.attachments.find((a) => a.attachmentId === id);
    return match ?? { error: `no attachment with that id — ${describeAvailable(message.attachments)}` };
  }

  const wanted = args.filename!.trim().toLowerCase();
  const matches = message.attachments.filter((a) => a.filename.toLowerCase() === wanted);
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) {
    return { error: `no attachment named "${args.filename}" — ${describeAvailable(message.attachments)}` };
  }
  return {
    error:
      `several attachments are named "${args.filename}"; pass attachment_id instead — ` +
      matches.map((a) => `${a.filename} (${a.attachmentId ?? 'inline'})`).join(', '),
  };
}

function filenameForExtraction(attachment: GmailAttachment): string {
  const filename = attachment.filename.trim() || 'attachment';
  if (/\.[a-z0-9]{1,8}$/i.test(filename)) return filename;
  const extension = MIME_EXTENSIONS[attachment.mimeType.toLowerCase()] ?? '';
  return `${filename}${extension}`;
}

function titleFor(message: GmailMessage, attachment: GmailAttachment): string {
  const subject = message.subject.replace(/\s+/g, ' ').trim();
  const filename = attachment.filename.replace(/\s+/g, ' ').trim();
  const title = subject ? `${subject} — ${filename}` : filename;
  return title.length > 200 ? `${title.slice(0, 197)}...` : title;
}

export function createGetEmailAttachmentTool(gmailForUser: GmailForUser): RegisteredTool {
  return {
    definition: {
      name: 'get_email_attachment',
      description:
        'Download and read one attachment from a Gmail message. PDFs (text layer or OCR for a scan), ' +
        'docx/odt/rtf/doc, and plain text/code are converted to Markdown and returned. Pass the ' +
        'attachment_id that get_email lists; filename is accepted when it is unambiguous. Read-only. ' +
        'Set save_as_document to true to also keep the Markdown in the Documents tab (the original ' +
        'stays in Gmail), which yields a document id that attach_record_media can link to a record.',
      parameters: {
        type: 'object',
        properties: {
          message_id: { type: 'string', description: 'Gmail message id from search_email.' },
          attachment_id: {
            type: 'string',
            description: 'The attachment id from get_email. Preferred: unambiguous when names repeat.',
          },
          filename: {
            type: 'string',
            description: 'Attachment filename from get_email, when only one attachment has that name.',
          },
          save_as_document: {
            type: 'boolean',
            description: 'Also save the converted Markdown as a document. Defaults to false (read only).',
          },
        },
        required: ['message_id'],
        additionalProperties: false,
      },
    },
    handler: async (args, ctx) => {
      const client = await gmailForUser(ctx.userId);
      if (!client) throw new Error(NOT_CONNECTED);
      if (!isGetEmailAttachmentArgs(args)) {
        throw new Error(
          'get_email_attachment requires a message_id string and either an attachment_id or a filename',
        );
      }

      const message = await client.getMessage(args.message_id.trim());
      const selected = findAttachment(message, args);
      if ('error' in selected) throw new Error(`get_email_attachment: ${selected.error}`);

      if (!selected.attachmentId) {
        return {
          status: 'unsupported',
          messageId: message.id,
          filename: selected.filename,
          mimeType: selected.mimeType,
          reason: 'this attachment is stored inline in the message body, not as a downloadable attachment',
        };
      }
      if (selected.size > MAX_ATTACHMENT_BYTES) {
        const mb = (selected.size / (1024 * 1024)).toFixed(1);
        throw new Error(
          `get_email_attachment: "${selected.filename}" is ${mb} MB; the limit is ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`,
        );
      }

      const bytes = await client.getAttachment(message.id, selected.attachmentId);
      if (bytes.length > MAX_ATTACHMENT_BYTES) {
        throw new Error(
          `get_email_attachment: "${selected.filename}" is ${(bytes.length / (1024 * 1024)).toFixed(1)} MB after download; the limit is ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`,
        );
      }

      const extraction = await extractAttachmentText({
        filename: filenameForExtraction(selected),
        mimeType: selected.mimeType,
        bytes,
      });
      if (extraction.status === 'unsupported') {
        log.info('email attachment could not be converted', {
          messageId: message.id,
          filename: selected.filename,
          reason: extraction.reason,
        });
        return {
          status: 'unsupported',
          messageId: message.id,
          filename: selected.filename,
          mimeType: selected.mimeType,
          reason: extraction.reason,
        };
      }

      log.info('read an email attachment', {
        messageId: message.id,
        filename: selected.filename,
        mimeType: selected.mimeType,
        bytes: bytes.length,
        charsOut: extraction.meta.totalChars,
        truncated: extraction.truncated,
      });

      const result: Record<string, unknown> = {
        status: 'ok',
        messageId: message.id,
        subject: message.subject,
        filename: selected.filename,
        mimeType: selected.mimeType,
        markdown: extraction.markdown,
        truncated: extraction.truncated,
        meta: extraction.meta,
      };

      // The model must not mistake a cut-off policy for the whole thing. The fields carry the
      // fact, and the saved document gets the same banner the chat upload path adds.
      const truncationNote = extraction.truncated
        ? `[truncated: showing the first ${extraction.markdown.length} of ${extraction.meta.totalChars} characters]`
        : undefined;
      if (truncationNote) result.truncationNote = truncationNote;

      if (args.save_as_document) {
        const saved = await writeEmailAttachmentDocument(ctx.db, ctx.userId, {
          title: titleFor(message, selected),
          markdown: truncationNote ? `${extraction.markdown}\n\n${truncationNote}` : extraction.markdown,
          messageId: message.id,
          attachmentId: selected.attachmentId,
          attachmentFilename: selected.filename,
          subject: message.subject,
          from: message.from,
        });
        result.documentId = saved.documentId;
        result.documentPath = saved.filePath;
      }

      return result;
    },
  };
}
