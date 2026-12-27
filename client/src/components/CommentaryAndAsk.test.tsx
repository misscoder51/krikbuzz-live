import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeAndSortCommentaries } from '../types/commentary';
import { AskMatchPanel } from './AskMatchPanel';
import { CommentaryFeed } from './CommentaryFeed';

describe('CommentaryFeed and AskMatchPanel components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('merges and deduplicates commentary by ballId in ascending ballSeq order', () => {
    const merged = mergeAndSortCommentaries(
      [{ ballId: 'b2', ballSeq: 2, text: 'Two runs!', status: 'FALLBACK' }],
      [
        { ballId: 'b1', ballSeq: 1, text: 'Dot ball!', status: 'GENERATED' },
        { ballId: 'b2', ballSeq: 2, text: 'Updated two runs!', status: 'GENERATED' }
      ]
    );
    expect(merged.map((m) => m.ballSeq)).toEqual([1, 2]);
    expect(merged[1].status).toBe('GENERATED');
  });

  it('renders CommentaryFeed history, dedups WS updates, and shows GEMINI vs TEMPLATE badges', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          commentaries: [
            { ballId: 'b1', ballSeq: 1, text: 'A dot ball from Nitin Bose.', status: 'FALLBACK' }
          ],
          hasMore: false
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const { rerender } = render(<CommentaryFeed matchId="demo" />);

    await waitFor(() => {
      expect(screen.getByText('A dot ball from Nitin Bose.')).toBeInTheDocument();
    });
    const list = screen.getByRole('list', { name: /persisted ball-by-ball commentary/i });
    expect(within(list).getByText('TEMPLATE')).toBeInTheDocument();

    rerender(
      <CommentaryFeed
        matchId="demo"
        incomingCommentary={{
          ballId: 'b2',
          ballSeq: 2,
          text: 'Cracking shot for four!',
          status: 'GENERATED'
        }}
      />
    );
    expect(within(list).getByText('Cracking shot for four!')).toBeInTheDocument();
    expect(within(list).getByText('GEMINI')).toBeInTheDocument();
  });

  it('submits Ask the Match questions via example buttons and shows answers & errors', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ answer: 'Aarav Mehta is the top scorer with 18 runs.' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'ASK_SERVICE_UNAVAILABLE',
              message: 'Ask the Match is temporarily unavailable. Please try again shortly.'
            }
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      );

    render(<AskMatchPanel matchId="demo" />);

    fireEvent.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));
    await waitFor(() => {
      expect(screen.getByText('Aarav Mehta is the top scorer with 18 runs.')).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/ask a question about the match/i);
    expect(input).toHaveValue('Who is the top scorer?');
    expect(screen.getAllByRole('button').filter((btn) => btn.textContent?.includes('?') || btn.textContent === 'Ask').length).toBeGreaterThanOrEqual(12);
    fireEvent.change(input, { target: { value: "What's the target?" } });
    fireEvent.click(screen.getByRole('button', { name: /^ask$/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/temporarily unavailable/i);
    });
  });
});
