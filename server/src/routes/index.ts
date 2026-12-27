import { Role } from '@prisma/client';
import { Router } from 'express';
import { getGeminiCoordinator } from '../ai/geminiCoordinator';
import { requireAuth, requireRole } from '../middleware/auth';
import healthRoutes from './health.routes';
import authRoutes from './auth.routes';
import matchRoutes from './match.routes';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/matches', matchRoutes);

// Admin-only non-sensitive Gemini quota observability counters (never exposes keys or prompts).
router.get('/metrics/gemini', requireAuth, requireRole(Role.ADMIN), (_req, res) => {
  res.status(200).json(getGeminiCoordinator().getMetrics());
});

export default router;
