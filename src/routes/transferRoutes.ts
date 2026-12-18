import { Router } from 'express';
import { createTransfer, getTransfers } from '../controllers/transferController';
import { authenticate } from '../middlewares/authMiddleware';
import { paymentsLimiter } from '../utils/rateLimit';

const router = Router();

router.use(authenticate);

router.post('/', paymentsLimiter, createTransfer);
router.get('/', getTransfers);

export default router;
