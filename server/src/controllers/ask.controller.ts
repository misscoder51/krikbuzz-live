import { NextFunction, Request, Response } from 'express';
import { askMatch } from '../ask/askService';
import type { AskQuestionInput } from '../ask/types';

export async function handleAskMatch(
  req: Request<{ id: string }, unknown, AskQuestionInput>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await askMatch(req.params.id, req.body.question);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
