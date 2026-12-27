import { Role } from '@prisma/client';
import { Router } from 'express';
import { handleAskMatch } from '../controllers/ask.controller';
import { handleGetChatHistory, handlePostChat } from '../controllers/chat.controller';
import { handleGetCommentary } from '../controllers/commentary.controller';
import {
  handleGetMatchBalls,
  handleListMatches,
  handleSimulateMatch
} from '../controllers/match.controller';
import {
  handleGetLeaderboard,
  handleGetUserPredictions,
  handleSubmitPrediction
} from '../controllers/prediction.controller';
import { askQuestionSchema } from '../ask/types';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { postChatSchema } from '../services/chat.service';
import { createPredictionSchema } from '../services/prediction.service';

const router = Router();

router.get('/', handleListMatches);
router.get('/:id/balls', handleGetMatchBalls);
router.post('/:id/simulate', requireAuth, requireRole(Role.ADMIN), handleSimulateMatch);
router.post(
  '/:id/predictions',
  requireAuth,
  requireRole(Role.FAN),
  validateBody(createPredictionSchema),
  handleSubmitPrediction
);
router.get('/:id/predictions', requireAuth, handleGetUserPredictions);
router.get('/:id/leaderboard', handleGetLeaderboard);
router.post('/:id/chat', requireAuth, validateBody(postChatSchema), handlePostChat);
router.get('/:id/chat', handleGetChatHistory);
router.get('/:id/commentary', handleGetCommentary);
router.post('/:id/ask', validateBody(askQuestionSchema), handleAskMatch);

export default router;
