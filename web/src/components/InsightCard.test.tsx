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

describe('InsightCardView flat plain-English presentation', () => {
  it('renders a semantic StatusBadge, human category, plain-English body and collapsible evidence', () => {
    const onOpen = vi.fn();
    render(<InsightCardView card={card} onOpen={onOpen} />);

    expect(screen.getByText('Good')).toBeInTheDocument();
    expect(screen.queryByText('positive')).not.toBeInTheDocument();
    expect(screen.getByText('Recovery')).toBeInTheDocument();
    // Raw database metric keys are not rendered as badges.
    expect(screen.queryByText('rmssd')).not.toBeInTheDocument();

    expect(screen.getByText(card.title)).toBeInTheDocument();
    expect(screen.getByText(card.whatItMeans!)).toBeInTheDocument();
    expect(screen.queryByText('What this means for you')).not.toBeInTheDocument();
    expect(screen.getByText('Try:')).toBeInTheDocument();
    expect(screen.getByText(card.whatToTry!)).toBeInTheDocument();

    const evidenceLabel = screen.getByText('Show evidence');
    expect(evidenceLabel.closest('summary')).not.toBeNull();
    expect(evidenceLabel.closest('details')).not.toBeNull();
    expect(screen.getByText(card.evidence!)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open in Insights/i }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('maps warning, alert and info severities to Watch, Attention and Learning', () => {
    const { rerender } = render(<InsightCardView card={{ ...card, severity: 'warning' }} />);
    expect(screen.getByText('Watch')).toBeInTheDocument();
    expect(screen.queryByText('warning')).not.toBeInTheDocument();

    rerender(<InsightCardView card={{ ...card, severity: 'alert' }} />);
    expect(screen.getByText('Attention')).toBeInTheDocument();
    expect(screen.queryByText('alert')).not.toBeInTheDocument();

    rerender(<InsightCardView card={{ ...card, severity: 'info' }} />);
    expect(screen.getByText('Learning')).toBeInTheDocument();
    expect(screen.queryByText('info')).not.toBeInTheDocument();
  });

  it('omits optional callouts when fields are missing without inventing copy', () => {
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

    expect(screen.getByText('Learning')).toBeInTheDocument();
    expect(screen.getByText('Sensor data')).toBeInTheDocument();
    expect(screen.getByText('Raw telemetry coverage')).toBeInTheDocument();
    expect(screen.getByText('Good signal is 94%.')).toBeInTheDocument();
    expect(screen.queryByText('Try:')).not.toBeInTheDocument();
    expect(screen.queryByText('Show evidence')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open in Insights/i })).not.toBeInTheDocument();
  });
});
