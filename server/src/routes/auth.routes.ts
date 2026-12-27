import { Router } from 'express';
import { handleLogin, handleSignup } from '../controllers/auth.controller';
import { validateBody } from '../middleware/validate';
import { loginSchema, signupSchema } from '../services/auth.service';

const router = Router();

router.post('/signup', validateBody(signupSchema), handleSignup);
router.post('/login', validateBody(loginSchema), handleLogin);

export default router;
