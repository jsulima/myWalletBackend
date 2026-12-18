import { Router } from 'express';
import { getCurrencyRates, refreshRates } from '../controllers/currencyController';
import { authenticate } from '../middlewares/authMiddleware';
import { refreshLimiter } from '../utils/rateLimit';

const router = Router();

router.get('/rates', getCurrencyRates);
router.post('/refresh', refreshLimiter, authenticate, refreshRates);

export default router;
