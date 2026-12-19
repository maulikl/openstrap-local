import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MarkdownReport } from './MarkdownReport';

describe('MarkdownReport', () => {
  it('renders Markdown headings, emphasis, lists and links', () => {
    const { container } = render(
      <MarkdownReport
        markdown={'# Weekly brief\n\n**Bold** and *italic*\n\n- one\n- two\n\n[Example](https://example.com)'}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Weekly brief' })).toBeInTheDocument();
    expect(container.querySelector('strong')?.textContent).toBe('Bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    const link = screen.getByRole('link', { name: 'Example' });
    expect(link).toHaveAttribute('href', 'https://example.com');
  });

  it('strips scripts and inline event handlers (XSS defence)', () => {
    const { container } = render(
      <MarkdownReport
        markdown={
          'Safe text\n\n<script>window.__xss = 1</script>\n\n<img src="x" onerror="alert(1)" alt="probe">\n\n<iframe src="https://evil.example"></iframe>'
        }
      />,
    );
    expect(screen.getByText('Safe text')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.innerHTML).not.toContain('<script');
    expect(container.innerHTML).not.toContain('onerror');
    expect(container.innerHTML).not.toContain('__xss');
  });

  it('renders a friendly message for empty content', () => {
    render(<MarkdownReport markdown="   " />);
    expect(screen.getByText('No report content was returned.')).toBeInTheDocument();
  });
});
