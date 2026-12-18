import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../utils/db';
import { getJwtSecret } from '../utils/jwt';

export interface AuthRequest extends Request {
  userId?: string;
}

interface TokenPayload {
  userId: string;
  /** Tokens issued before tokenVersion existed are treated as version 0. */
  tokenVersion?: number;
}

export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: No token provided' });
    return;
  }

  const token = authHeader.split(' ')[1];

  let decoded: TokenPayload;
  try {
    decoded = jwt.verify(token, getJwtSecret()) as TokenPayload;
    if (!decoded?.userId) throw new Error('Invalid token payload');
  } catch {
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { tokenVersion: true },
    });

    if (!user || user.tokenVersion !== (decoded.tokenVersion ?? 0)) {
      res.status(401).json({ error: 'Unauthorized: Invalid token' });
      return;
    }
  } catch (error) {
    console.error('Authenticate Error:', error);
    res.status(500).json({ error: 'Failed to authenticate' });
    return;
  }

  req.userId = decoded.userId;
  next();
};
