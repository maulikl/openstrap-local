import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

let shouldThrow = true;

function Bomb() {
  if (shouldThrow) throw new Error('boom');
  return <div>Recovered view</div>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    shouldThrow = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('catches render errors and recovers when Retry view is clicked', () => {
    render(
      <ErrorBoundary title="Test view crashed">
        <Bomb />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Test view crashed')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry view' })).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry view' }));
    expect(screen.getByText('Recovered view')).toBeInTheDocument();
  });

  it('offers Return to Overview via the callback', () => {
    const onReturnToOverview = vi.fn();
    render(
      <ErrorBoundary onReturnToOverview={onReturnToOverview}>
        <Bomb />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Return to Overview' }));
    expect(onReturnToOverview).toHaveBeenCalledTimes(1);
  });
});
