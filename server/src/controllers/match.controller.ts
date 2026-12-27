import { NextFunction, Request, Response } from 'express';
import {
  ensureMatchSimulation,
  getBallsSince,
  getRecentBallsTail,
  listMatches,
  parseBeforeSeqParam,
  parseSinceParam,
  parseTailParam
} from '../services/match.service';
import { AppError } from '../utils/errors';

export async function handleListMatches(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await listMatches();
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleGetMatchBalls(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const hasSince = req.query.since !== undefined;
    const hasTail = req.query.tail !== undefined;
    const hasBeforeSeq = req.query.beforeSeq !== undefined;

    if (hasSince && (hasTail || hasBeforeSeq)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "since" cannot be combined with "tail" or "beforeSeq"'
      );
    }

    if (hasBeforeSeq && !hasTail) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "beforeSeq" requires "tail"'
      );
    }

    if (hasTail) {
      const tail = parseTailParam(req.query.tail);
      const beforeSeq = parseBeforeSeqParam(req.query.beforeSeq);
      const result = await getRecentBallsTail(req.params.id, tail, beforeSeq);
      res.status(200).json(result);
      return;
    }

    const since = parseSinceParam(req.query.since);
    const result = await getBallsSince(req.params.id, since);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleSimulateMatch(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await ensureMatchSimulation(req.params.id);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
