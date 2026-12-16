import { Router } from 'express';
import { getCurrencyRates, refreshRates } from '../controllers/currencyController';
import { authenticate } from '../middlewares/authMiddleware';

const router = Router();

router.get('/rates', getCurrencyRates);
router.post('/refresh', authenticate, refreshRates);

export default router;
