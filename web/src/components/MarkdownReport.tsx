import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: true });

/** Renderer for AI Analyst Markdown — sanitized, styled, no raw HTML injection. */
export function MarkdownReport({ markdown, className = '' }: { markdown: string; className?: string }) {
  const html = useMemo(() => {
    const parsed = marked.parse(markdown ?? '', { async: false }) as string;
    return DOMPurify.sanitize(parsed, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'script'],
    });
  }, [markdown]);

  if (!markdown?.trim()) {
    return <p className="text-[12px] text-muted">No report content was returned.</p>;
  }

  return <div className={`md-report ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
