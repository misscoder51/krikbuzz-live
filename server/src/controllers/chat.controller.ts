import { NextFunction, Request, Response } from 'express';
import {
  ChatRateLimitError,
  getChatHistory,
  parseChatHistoryQuery,
  postChatMessage,
  type PostChatInput
} from '../services/chat.service';
import { AppError } from '../utils/errors';

export async function handlePostChat(
  req: Request<{ id: string }, unknown, PostChatInput>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const result = await postChatMessage(req.params.id, req.user.id, req.body);
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof ChatRateLimitError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    next(error);
  }
}

export async function handleGetChatHistory(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { limit, before } = parseChatHistoryQuery({
      limit: req.query.limit,
      before: req.query.before
    });
    const result = await getChatHistory(req.params.id, limit, before);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
