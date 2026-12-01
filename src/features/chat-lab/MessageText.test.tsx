import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MessageText } from './MessageText';

describe('MessageText', () => {
  it('keeps ordinary replies readable as one text block', () => {
    render(<MessageText text="All set — I booked the task." />);
    expect(screen.getByText('All set — I booked the task.')).toBeInTheDocument();
  });

  it('formats labels, bullets, bold and inline code', () => {
    const { container } = render(
      <MessageText
        text={'Key difference: **opportunity cost** is `what you give up`.\n- Review the notes\n- Ship the draft'}
      />
    );

    expect(screen.getByText('Key difference:')).toBeInTheDocument();
    expect(screen.getByText('opportunity cost')).toBeInTheDocument();
    expect(screen.getByText('what you give up')).toBeInTheDocument();
    expect(container.querySelectorAll('.vdb-message-list-item')).toHaveLength(2);
  });

  it('renders cited source URLs as safe links', () => {
    render(<MessageText text="Sources:\n- CISA: Data Backup Options — https://www.cisa.gov/example.pdf" />);
    expect(screen.getByRole('link', { name: 'https://www.cisa.gov/example.pdf' })).toHaveAttribute(
      'href',
      'https://www.cisa.gov/example.pdf'
    );
    expect(screen.getByRole('link')).toHaveAttribute('rel', 'noreferrer');
  });
});
