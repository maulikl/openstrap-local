import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SourceBadge } from './SourceBadge';

describe('SourceBadge provenance honesty', () => {
  it('renders WHOOP Import only for whoop_export or imported=true', () => {
    const { unmount } = render(<SourceBadge source="whoop_export" />);
    expect(screen.getByText('WHOOP Import')).toBeInTheDocument();
    unmount();

    render(<SourceBadge imported />);
    expect(screen.getByText('WHOOP Import')).toBeInTheDocument();
  });

  it('renders Native Band for explicit band source or imported=false with provenance', () => {
    const { unmount } = render(<SourceBadge source="band" />);
    expect(screen.getByText('Native Band')).toBeInTheDocument();
    unmount();

    const second = render(<SourceBadge source="band" deviceFamily="gen5" />);
    expect(screen.getByText('Native GEN5')).toBeInTheDocument();
    second.unmount();

    render(<SourceBadge imported={false} deviceFamily="gen5" />);
    expect(screen.getByText('Native GEN5')).toBeInTheDocument();
  });

  it('renders neutral Unknown when provenance is missing instead of guessing', () => {
    render(<SourceBadge />);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.queryByText(/WHOOP Import/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Native Band/)).not.toBeInTheDocument();
  });

  it('renders titleCase(source) for an unrecognised source without import/band claims', () => {
    render(<SourceBadge source="mystery_device" />);
    expect(screen.getByText('Mystery Device')).toBeInTheDocument();
    expect(screen.queryByText(/WHOOP Import/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Native Band/)).not.toBeInTheDocument();
  });

  it('keeps compact labels honest', () => {
    const { rerender } = render(<SourceBadge compact />);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    rerender(<SourceBadge source="whoop_export" compact />);
    expect(screen.getByText('Import')).toBeInTheDocument();
    rerender(<SourceBadge source="band" compact />);
    expect(screen.getByText('Native')).toBeInTheDocument();
  });
});
