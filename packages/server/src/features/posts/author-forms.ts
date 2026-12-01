import { systemMessage } from '../../platform/messages.js';
import formBody from '@fastify/formbody';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { formInput } from '../../platform/csrf.js';
import { markdownToHtml } from './authoring/markdown.js';
import { isoLocalMillis } from '../../platform/date-format.js';
import { sanitizePostHtml } from './post-html.js';
import { plainText } from './services/post-content.js';
import { done, failure } from '../../platform/response.js';

interface FormViewer {
  id: number;
  username?: string;
  hasEditorRole: boolean;
  isStaff?: boolean;
  notifyCount?: number;
  hasConnectedTelegram?: boolean;
}

interface FormOptions {
  currentUser: (request: FastifyRequest) => Promise<FormViewer | null>;
  validateCsrf: (request: FastifyRequest) => boolean;
  siteUrl: URL;
}

const bodyLimit = 1024 * 1024;
const titleLimit = 50;
const previewLimit = 120;

type TemplateFormat = 'markdown' | 'html';

type FormFields = { title?: string; content?: string; contentFormat?: TemplateFormat };

function hasTemplateContent(html: string): boolean {
  if (/<(img|video|iframe|table|pre)\b/i.test(html)) return true;
  return (
    html
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim().length > 0
  );
}

function templateHtml(template: { content: string; contentFormat: string }): string {
  return template.contentFormat === 'html' ? sanitizePostHtml(template.content) : markdownToHtml(template.content);
}

function templatePreview(template: { content: string; contentFormat: string }): string {
  const characters = Array.from(plainText(templateHtml(template)));
  return characters.length > previewLimit
    ? `${characters
        .slice(0, previewLimit - 1)
        .join('')
        .trimEnd()}…`
    : characters.join('');
}

function readFormFields(input: Record<string, unknown>, partial: boolean): FormFields | string {
  const fields: FormFields = {};
  if (!partial || input.title !== undefined) {
    const title = input.title ?? '';
    if (typeof title !== 'string') return systemMessage('Check the template.');
    if (!title.trim()) return systemMessage('Enter a template title.');
    if (title.length > titleLimit) return systemMessage('Template titles must be 50 characters or fewer.');
    fields.title = title;
  }
  if (!partial || input.content !== undefined) {
    const content = input.content ?? '';
    const contentFormat = input.contentFormat ?? 'markdown';
    if (typeof content !== 'string' || (contentFormat !== 'markdown' && contentFormat !== 'html')) {
      return systemMessage('Check the template.');
    }
    const stored = contentFormat === 'html' ? sanitizePostHtml(content) : content;
    if (!hasTemplateContent(templateHtml({ content: stored, contentFormat }))) {
      return systemMessage('Enter template content.');
    }
    fields.content = stored;
    fields.contentFormat = contentFormat;
  }
  if (fields.title === undefined && fields.content === undefined) return systemMessage('Check the template.');
  return fields;
}

export function registerAuthorForms(app: FastifyInstance, db: PrismaClient, options: FormOptions) {
  app.register(async (routes) => {
    await routes.register(formBody);
    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
    });
    const handle = async (request: FastifyRequest<{ Params: { id?: string } }>, reply: FastifyReply) => {
      const editor = await options.currentUser(request);
      if (!editor) return failure('NL');
      if (!editor.hasEditorRole) return failure('RJ', 'Author access is required.');
      const input = formInput(request);
      const rawId = request.params?.id;
      const id = typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : undefined;
      if (rawId !== undefined && (!id || !Number.isSafeInteger(id))) return reply.code(404).send('Not found');
      const selected = id
        ? await db.formTemplate.findFirst({
            where: { id, userId: editor.id },
            select: { id: true, title: true, content: true, contentFormat: true },
          })
        : null;
      if (id && !selected) return reply.code(404).send('Not found');
      const forms = () =>
        db.formTemplate.findMany({
          where: { userId: editor.id },
          orderBy: { id: 'asc' },
          select: { id: true, title: true, content: true, contentFormat: true, createdAt: true },
        });
      if (request.method === 'GET') {
        if (selected) return done({ id: selected.id, title: selected.title, content: templateHtml(selected) });
        return done({
          forms: (await forms()).map((form) => ({
            id: form.id,
            title: form.title,
            preview: templatePreview(form),
            createdDate: isoLocalMillis(form.createdAt),
          })),
        });
      }
      if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      if (request.method === 'DELETE' || input.action === 'delete') {
        if (!id) return reply.code(404).send('Not found');
        await db.formTemplate.deleteMany({ where: { id, userId: editor.id } });
      } else {
        const fields = readFormFields(input, Boolean(id));
        if (typeof fields === 'string') return failure('IP', fields);
        if (id) {
          await db.formTemplate.updateMany({
            where: { id, userId: editor.id },
            data: { ...fields, updatedAt: new Date() },
          });
        } else {
          const { title = '', content = '', contentFormat = 'markdown' } = fields;
          return done(
            await db.formTemplate.create({
              data: { title, content, contentFormat, userId: editor.id },
              select: { id: true },
            }),
          );
        }
      }
      return done();
    };
    type Request = { Params: { id?: string } };
    routes.route<Request>({
      method: ['GET', 'POST'],
      url: '/v1/forms',
      bodyLimit,
      config: { bodyAccess: 'author' },
      handler: handle,
    });
    routes.route<Request>({
      method: ['GET', 'PUT', 'DELETE'],
      url: '/v1/forms/:id',
      bodyLimit,
      config: { bodyAccess: 'author' },
      handler: handle,
    });
    routes.post('/v1/markdown', { bodyLimit, config: { bodyAccess: 'author' } }, async (request, reply) => {
      const editor = await options.currentUser(request);
      if (!editor) return failure('NL');
      if (!editor.hasEditorRole) return failure('RJ', 'Author access is required.');
      if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      const { text, sourceType } = formInput(request);
      return typeof text === 'string' && text
        ? done({ html: sourceType === 'html' ? sanitizePostHtml(text) : markdownToHtml(text) })
        : failure('IP', systemMessage('The text is empty.'));
    });
  });
}
