import { NextFunction, Request, Response } from 'express';
import { ZodSchema } from 'zod';
import { AppError } from '../utils/errors';

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message
      }));

      next(new AppError(400, 'VALIDATION_ERROR', 'Invalid request body', issues));
      return;
    }

    // Replace req.body with the validated output so unknown fields (e.g. role on signup) are stripped.
    req.body = result.data;
    next();
  };
}
