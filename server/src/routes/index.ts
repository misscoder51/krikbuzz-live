import { Router } from 'express';
import healthRoutes from './health.routes';
import authRoutes from './auth.routes';
import matchRoutes from './match.routes';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/matches', matchRoutes);

export default router;
