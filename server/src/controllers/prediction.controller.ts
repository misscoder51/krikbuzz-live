import { NextFunction, Request, Response } from 'express';
import {
  CreatePredictionInput,
  getMatchLeaderboard,
  getUserMatchPredictions,
  submitPrediction
} from '../services/prediction.service';
import { AppError } from '../utils/errors';

export async function handleSubmitPrediction(
  req: Request<{ id: string }, unknown, CreatePredictionInput>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const prediction = await submitPrediction(req.params.id, req.user.id, req.body);
    res.status(201).json(prediction);
  } catch (error) {
    next(error);
  }
}

export async function handleGetUserPredictions(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const snapshot = await getUserMatchPredictions(req.params.id, req.user.id);
    res.status(200).json(snapshot);
  } catch (error) {
    next(error);
  }
}

export async function handleGetLeaderboard(
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const leaderboard = await getMatchLeaderboard(req.params.id);
    res.status(200).json(leaderboard);
  } catch (error) {
    next(error);
  }
}
