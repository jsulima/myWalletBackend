import { Router } from 'express';
import { getCredits, getCreditSummary, createCredit, updateCredit, deleteCredit, payCredit } from '../controllers/creditController';
import { authenticate } from '../middlewares/authMiddleware';
import { paymentsLimiter } from '../utils/rateLimit';

const router = Router();

router.use(authenticate);

router.get('/', getCredits);
router.get('/summary', getCreditSummary);
router.post('/', createCredit);
router.put('/:id', updateCredit);
router.delete('/:id', deleteCredit);
router.post('/:id/pay', paymentsLimiter, payCredit);

export default router;
