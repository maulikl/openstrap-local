import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InsightCardView } from './InsightCard';
import type { InsightCard } from '../lib/types';

const card: InsightCard = {
  id: 'card-1',
  category: 'recovery',
  severity: 'positive',
  title: 'HRV is steady',
  detail: '7-day HRV is within your normal band.',
  evidence: 'lnRMSSD 4.12 vs 4.08 baseline; SWC ±0.14',
  whatItMeans: 'Your nervous system is tolerating your current routine.',
  whatToTry: 'Keep your usual sleep and wind-down time steady this week.',
  metric: 'rmssd',
};

describe('InsightCardView plain-English presentation', () => {
  it('prominently renders whatItMeans and whatToTry alongside secondary evidence', () => {
    const onOpen = vi.fn();
    render(<InsightCardView card={card} onOpen={onOpen} />);

    expect(screen.getByText('What this means for you')).toBeInTheDocument();
    expect(screen.getByText(card.whatItMeans!)).toBeInTheDocument();
    expect(screen.getByText('What to try')).toBeInTheDocument();
    expect(screen.getByText(card.whatToTry!)).toBeInTheDocument();

    expect(screen.getByText('Evidence')).toBeInTheDocument();
    expect(screen.getByText(card.evidence!)).toBeInTheDocument();
    expect(screen.getByText('rmssd')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('omits plain-English callouts when fields are missing without inventing copy', () => {
    render(
      <InsightCardView
        card={{
          id: 'card-2',
          category: 'raw',
          severity: 'info',
          title: 'Raw telemetry coverage',
          detail: 'Good signal is 94%.',
        }}
      />,
    );

    expect(screen.getByText('Raw telemetry coverage')).toBeInTheDocument();
    expect(screen.getByText('Good signal is 94%.')).toBeInTheDocument();
    expect(screen.queryByText('What this means for you')).not.toBeInTheDocument();
    expect(screen.queryByText('What to try')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toBeDisabled();
  });
});
