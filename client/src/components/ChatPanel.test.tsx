import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeAndSortChatMessages, type ChatMessageItem } from '../types/chat';
import { ChatPanel } from './ChatPanel';

function makeMsg(id: string, text: string, createdAt: string): ChatMessageItem {
  return {
    id,
    matchId: 'demo',
    user: { id: 'u1', name: 'Asha' },
    text,
    createdAt
  };
}

describe('ChatPanel and chat history merge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deduplicates and sorts merged HTTP history and WebSocket messages chronologically', () => {
    const merged = mergeAndSortChatMessages(
      [makeMsg('m2', 'Second', '2026-12-24T00:00:02.000Z')],
      [
        makeMsg('m1', 'First', '2026-12-24T00:00:01.000Z'),
        makeMsg('m2', 'Second', '2026-12-24T00:00:02.000Z')
      ]
    );
    expect(merged.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('sends a message, deduplicates WS echo by message ID, and displays 422 and 429 feedback', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messages: [], nextBefore: null, hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: {
              ...makeMsg('m-1', 'Great shot!', '2026-12-24T00:00:05.000Z'),
              moderationStatus: 'FALLBACK_APPROVED'
            }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'MESSAGE_REJECTED',
              message: 'Your message was rejected by moderation for violating community guidelines'
            }
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'RATE_LIMITED',
              message: 'Rate limit exceeded: maximum 5 messages per 10 seconds.'
            }
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const { rerender } = render(
      <ChatPanel
        matchId="demo"
        user={{ id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'FAN' }}
        token="jwt-token"
        connectionState="CONNECTED"
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/No messages yet/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/chat message/i);
    fireEvent.change(input, { target: { value: 'Great shot!' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText('Great shot!')).toBeInTheDocument();
    });

    // Simulate WebSocket echo of the exact same message ID -> must NOT duplicate!
    rerender(
      <ChatPanel
        matchId="demo"
        user={{ id: 'u1', email: 'asha@example.com', name: 'Asha', role: 'FAN' }}
        token="jwt-token"
        connectionState="CONNECTED"
        incomingMessage={makeMsg('m-1', 'Great shot!', '2026-12-24T00:00:05.000Z')}
      />
    );
    expect(screen.getAllByText('Great shot!')).toHaveLength(1);

    // 422 moderation rejection
    fireEvent.change(input, { target: { value: 'Abusive text' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/rejected by moderation/i);
    });

    // 429 rate limit
    fireEvent.change(input, { target: { value: 'Spam' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Rate limit exceeded/i);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});
