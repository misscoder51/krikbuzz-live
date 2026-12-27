import { NextFunction, Request, Response } from 'express';
import {
  getCommentaryHistory,
  parseCommentaryHistoryQuery
} from '../commentary/commentaryService';

export async function handleGetCommentary(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { limit, afterSeq } = parseCommentaryHistoryQuery({
      limit: req.query.limit,
      afterSeq: req.query.afterSeq
    });
    const result = await getCommentaryHistory(req.params.id, limit, afterSeq);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
