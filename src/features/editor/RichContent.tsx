/**
 * Read-only rendering of a Tiptap document as plain React elements. A feed can hold hundreds of
 * comments; a ProseMirror view per comment would cost a few milliseconds each, this costs almost
 * nothing. The markup mirrors what the editor renders so `prose-orbit` styles both the same way.
 */
import { memo, type ReactNode } from 'react';

import { cn } from '../../lib/cn';
import type { RichDoc } from '../../lib/types';
import { isDocEmpty, safeHref } from './doc';
import { TASK_CHIP_CLASS } from './taskRef';

type Mark = { type: string; attrs?: Record<string, unknown> };

function withMarks(text: ReactNode, marks: unknown[] | undefined, key: string): ReactNode {
  let out = text;
  for (const raw of marks ?? []) {
    const mark = raw as Mark;
    switch (mark.type) {
      case 'bold':
        out = <strong>{out}</strong>;
        break;
      case 'italic':
        out = <em>{out}</em>;
        break;
      case 'strike':
        out = <s>{out}</s>;
        break;
      case 'underline':
        out = <u>{out}</u>;
        break;
      case 'code':
        out = <code>{out}</code>;
        break;
      case 'link': {
        const href = safeHref(mark.attrs?.href);
        if (href) {
          out = (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
              {out}
            </a>
          );
        }
        break;
      }
    }
  }
  return <span key={key}>{out}</span>;
}

function children(node: RichDoc, key: string): ReactNode[] {
  return (node.content ?? []).map((c, i) => renderNode(c, `${key}.${i}`));
}

function renderNode(node: RichDoc, key: string): ReactNode {
  const attrs = node.attrs ?? {};
  switch (node.type) {
    case 'text':
      return withMarks(node.text ?? '', node.marks, key);
    case 'paragraph':
      // An empty paragraph is a blank line the author typed; keep its height.
      return <p key={key}>{node.content?.length ? children(node, key) : <br />}</p>;
    case 'heading': {
      const level = Math.min(3, Math.max(1, Number(attrs.level) || 1));
      const Tag = (`h${level}` as 'h1' | 'h2' | 'h3');
      return <Tag key={key}>{children(node, key)}</Tag>;
    }
    case 'bulletList':
      return <ul key={key}>{children(node, key)}</ul>;
    case 'orderedList': {
      const start = Number(attrs.start) || 1;
      return (
        <ol key={key} start={start === 1 ? undefined : start}>
          {children(node, key)}
        </ol>
      );
    }
    case 'listItem':
      return <li key={key}>{children(node, key)}</li>;
    case 'taskList':
      return (
        <ul key={key} data-type="taskList">
          {children(node, key)}
        </ul>
      );
    case 'taskItem': {
      const checked = attrs.checked === true;
      return (
        <li key={key} data-type="taskItem" data-checked={checked ? 'true' : 'false'}>
          <label>
            <input type="checkbox" checked={checked} disabled readOnly aria-label={checked ? 'Done' : 'Not done'} />
          </label>
          <div>{children(node, key)}</div>
        </li>
      );
    }
    case 'blockquote':
      return <blockquote key={key}>{children(node, key)}</blockquote>;
    case 'codeBlock':
      return (
        <pre key={key}>
          <code>{(node.content ?? []).map((c) => c.text ?? '').join('')}</code>
        </pre>
      );
    case 'hardBreak':
      return <br key={key} />;
    case 'horizontalRule':
      return <hr key={key} />;
    case 'mention':
      return (
        <span key={key} className="mention" data-type="mention" data-id={String(attrs.id ?? '')}>
          @{String(attrs.label ?? attrs.id ?? '')}
        </span>
      );
    case 'taskRef':
      // The page hosting it opens the task on click (see DocPage); the href is the fallback.
      return (
        <a key={key} href={`?task=${encodeURIComponent(String(attrs.id ?? ''))}`} data-task-ref={String(attrs.id ?? '')} className={TASK_CHIP_CLASS}>
          {String(attrs.label || 'Task')}
        </a>
      );
    default:
      // Unknown nodes (from a newer client, say) still show their text.
      return node.content ? <div key={key}>{children(node, key)}</div> : node.text ? <span key={key}>{node.text}</span> : null;
  }
}

export const RichContent = memo(function RichContent({ doc, className, placeholder }: { doc: RichDoc | null | undefined; className?: string; placeholder?: string }) {
  if (isDocEmpty(doc)) {
    return placeholder ? <p className={cn('text-ink-4', className)}>{placeholder}</p> : null;
  }
  return <div className={cn('prose-orbit break-words', className)}>{children(doc!, 'n')}</div>;
});
