import { NextFunction, Request, Response } from 'express';
import { LoginInput, SignupInput, login, signup } from '../services/auth.service';

export async function handleSignup(
  req: Request<unknown, unknown, SignupInput>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await signup(req.body);
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleLogin(
  req: Request<unknown, unknown, LoginInput>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await login(req.body);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
