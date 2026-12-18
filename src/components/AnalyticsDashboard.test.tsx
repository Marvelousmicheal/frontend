import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import AnalyticsDashboard from './AnalyticsDashboard';

// USDC has 6 decimal places. Fixtures are expressed in base units (micro-USDC)
// so that sorting, totals, and shares can be verified at supported precision.
const USDC_DECIMALS = 6;
const toBaseUnits = (amount: string): bigint => {
  const [whole, fraction = ''] = amount.split('.');
  const paddedFraction = (fraction + '0'.repeat(USDC_DECIMALS)).slice(0, USDC_DECIMALS);
  return BigInt(whole) * BigInt(10 ** USDC_DECIMALS) + BigInt(paddedFraction || '0');
};

const formatUsdc = (baseUnits: bigint): string => {
  const divisor = BigInt(10 ** USDC_DECIMALS);
  const whole = baseUnits / divisor;
  const fraction = (baseUnits % divisor).toString().padStart(USDC_DECIMALS, '0');
  return `${whole}.${fraction}`;
};

const PAYMENTS = [
  {
    id: 'pay-1',
    payer: '0x1111111111111111111111111111111111111111',
    amount: '0.000001',
    timestamp: '2024-01-15T10:00:00.000Z',
  },
  {
    id: 'pay-2',
    payer: '0x2222222222222222222222222222222222222222',
    amount: '12.500000',
    timestamp: '2024-01-16T12:30:00.000Z',
  },
  {
    id: 'pay-3',
    payer: '0x3333333333333333333333333333333333333333',
    amount: '0.100000',
    timestamp: '2024-01-17T08:45:00.000Z',
  },
  {
    id: 'pay-4',
    payer: '0x4444444444444444444444444444444444444444',
    amount: '3.000000',
    timestamp: '2024-01-18T16:15:00.000Z',
  },
];

const TOTAL_BASE_UNITS = PAYMENTS.reduce(
  (sum, payment) => sum + toBaseUnits(payment.amount),
  BigInt(0),
);

const setViewportWidth = (width: number) => {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
};

describe('AnalyticsDashboard', () => {
  beforeEach(() => {
    setViewportWidth(1280);
  });

  describe('#413 creator earnings consistency at USDC precision', () => {
    it('sorts payments by amount at USDC precision', () => {
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const rows = screen.getAllByTestId('payment-row');
      const amounts = rows.map((row) => row.getAttribute('data-amount'));

      const expectedSorted = [...PAYMENTS]
        .sort((a, b) => {
          const diff = toBaseUnits(b.amount) - toBaseUnits(a.amount);
          return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : 0;
        })
        .map((payment) => payment.amount);

      expect(amounts).toEqual(expectedSorted);
    });

    it('computes the total at USDC precision without floating point drift', () => {
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const total = screen.getByTestId('total-revenue');
      expect(total).toHaveAttribute('data-amount', formatUsdc(TOTAL_BASE_UNITS));
      expect(total).toHaveTextContent(formatUsdc(TOTAL_BASE_UNITS));
    });

    it('computes shares that sum to 100% at USDC precision', () => {
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const rows = screen.getAllByTestId('payment-row');
      const shareValues = rows.map((row) => {
        const share = row.getAttribute('data-share');
        expect(share).not.toBeNull();
        return Number(share);
      });

      const sum = shareValues.reduce((acc, value) => acc + value, 0);
      expect(sum).toBeCloseTo(100, 4);

      rows.forEach((row) => {
        const amount = row.getAttribute('data-amount') as string;
        const expectedShare =
          (Number(toBaseUnits(amount)) / Number(TOTAL_BASE_UNITS)) * 100;
        expect(Number(row.getAttribute('data-share'))).toBeCloseTo(expectedShare, 4);
      });
    });
  });

  describe('#414 expanded payment details on narrow screens', () => {
    it('shows payer, amount, and timestamp without horizontal scrolling or hover', () => {
      setViewportWidth(320);
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const rows = screen.getAllByTestId('payment-row');
      const firstRow = rows[0];

      // Expand details via click (not hover-dependent).
      fireEvent.click(within(firstRow).getByRole('button', { name: /details/i }));

      const details = within(firstRow).getByTestId('payment-details');
      expect(details).toBeVisible();

      const payment = PAYMENTS.find(
        (p) => p.id === firstRow.getAttribute('data-payment-id'),
      );
      expect(payment).toBeDefined();

      expect(within(details).getByText(payment!.payer)).toBeVisible();
      expect(within(details).getByText(payment!.amount)).toBeVisible();
      expect(
        within(details).getByText(new Date(payment!.timestamp).toLocaleString()),
      ).toBeVisible();

      // No horizontal scrolling required: the details container must not overflow.
      expect(details).toHaveStyle({ overflowX: 'visible' });
      expect(details.scrollWidth).toBeLessThanOrEqual(details.clientWidth);
    });

    it('keeps details accessible without hover at narrow viewport widths', () => {
      setViewportWidth(375);
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const rows = screen.getAllByTestId('payment-row');
      const firstRow = rows[0];

      // Details should not be present before interaction.
      expect(within(firstRow).queryByTestId('payment-details')).not.toBeInTheDocument();

      fireEvent.click(within(firstRow).getByRole('button', { name: /details/i }));
      expect(within(firstRow).getByTestId('payment-details')).toBeVisible();
    });
  });

  describe('#415 reporting period and aggregate vs recent activity', () => {
    it('identifies the reporting period', () => {
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const period = screen.getByTestId('reporting-period');
      expect(period).toBeVisible();
      expect(period).toHaveTextContent(/reporting period/i);
    });

    it('distinguishes aggregate revenue from recent payment activity', () => {
      render(<AnalyticsDashboard payments={PAYMENTS} />);

      const aggregate = screen.getByTestId('aggregate-revenue');
      const recent = screen.getByTestId('recent-payments');

      expect(aggregate).toBeVisible();
      expect(recent).toBeVisible();
      expect(aggregate).not.toBe(recent);

      expect(aggregate).toHaveTextContent(/aggregate/i);
      expect(recent).toHaveTextContent(/recent/i);
    });
  });
});